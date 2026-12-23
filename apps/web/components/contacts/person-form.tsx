'use client';

/** Add a person, or change one (G1). Name and phone are needed; the rest is optional. Own fields show by their type. */

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { SCREENING_LANGUAGE_LABEL } from '@/lib/api';
import { ApiClientError, toUserMessage } from '@/lib/errors';
import { useMe } from '@/lib/use-me';
import { addContact, contactsKey, listFields, recordConsent, updateContact, type Contact, type ContactField, type PersonInput } from './api';

const asText = (v: unknown) => (v === null || v === undefined ? '' : String(v));

/** A field's typed value from what was typed: empty clears it. */
function fieldValue(f: ContactField, text: string): string | number | boolean | null {
  if (text === '') return null;
  if (f.type === 'number') return Number(text);
  if (f.type === 'boolean') return text === 'yes';
  return text;
}

const BOX = /^(name|phone|email|language|timeZone|tags|fields\..+)$/;

/** Errors for a box go under it; the rest (the server's "person" ones) go in one alert. A typed number is never told to "Add a phone number". */
export function placeErrors(errors: readonly { field: string; message: string }[], phoneTyped: boolean) {
  const next: Record<string, string> = {};
  const rest: string[] = [];
  for (const f of errors) {
    if (f.field === 'phone' && phoneTyped && /^Add a phone number/.test(f.message)) continue;
    if (BOX.test(f.field)) next[f.field] = f.message;
    else rest.push(f.message);
  }
  return { next, form: rest.join(' ') };
}

export function PersonForm({ open, onOpenChange, person }: { open: boolean; onOpenChange: (open: boolean) => void; person?: Contact }) {
  const queryClient = useQueryClient();
  const fields = useQuery({ queryKey: [...contactsKey, 'fields'], queryFn: listFields, enabled: open });
  const [name, setName] = useState(person?.name ?? '');
  // A masked number is not editable: leaving it empty keeps the saved one.
  const [phone, setPhone] = useState(person && !person.phoneMasked ? person.phone : '');
  const [email, setEmail] = useState(person?.email ?? '');
  const [language, setLanguage] = useState(person?.language ?? '');
  const [timeZone, setTimeZone] = useState(person?.timeZone ?? '');
  const [tags, setTags] = useState((person?.tags ?? []).join(', '));
  const [own, setOwn] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(person?.fields ?? {}).map(([k, v]) => [k, v === true ? 'yes' : v === false ? 'no' : asText(v)])),
  );
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [okToCall, setOkToCall] = useState(false);
  const myName = useMe().data?.user.name ?? 'your team';

  const save = useMutation({
    mutationFn: async () => {
      const input: PersonInput = {
        name: name.trim(),
        email: email.trim() || null,
        language: language || null,
        timeZone: timeZone.trim() || null,
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
        fields: Object.fromEntries((fields.data?.items ?? []).map((f) => [f.key, fieldValue(f, own[f.key] ?? '')])),
      };
      if (phone.trim()) input.phone = phone.trim();
      if (person) return updateContact(person.id, input);
      const added = await addContact({ ...input, phone: phone.trim() });
      // One tick, and who said so and when is kept with it.
      if (okToCall) await recordConsent(added.id, { granted: true, wording: `Confirmed by ${myName} when adding them` });
      return added;
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: contactsKey });
      const again = !person && 'created' in saved && saved.created === false;
      toast.success(again ? 'That number was already in Contacts. We updated that person.' : person ? 'Saved' : 'Added');
      if (saved.phoneNote) toast.message(saved.phoneNote);
      onOpenChange(false);
    },
    onError: (e) => {
      const { next, form } = placeErrors(e instanceof ApiClientError ? e.fieldErrors : [], !!phone.trim());
      setProblems(form || Object.keys(next).length ? { ...next, ...(form ? { form } : {}) } : { form: toUserMessage(e, person ? 'save this person' : 'add this person').detail });
    },
  });

  function submit() {
    const missing: Record<string, string> = {};
    if (!name.trim()) missing.name = 'Write their name.';
    if (!person && !phone.trim()) missing.phone = 'Write their mobile number.';
    setProblems(missing);
    if (Object.keys(missing).length === 0) save.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !save.isPending && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{person ? 'Change details' : 'Add a person'}</DialogTitle>
          <DialogDescription>
            {person ? 'Leave a box empty to clear it.' : 'Name and mobile number are needed. We can’t call numbers outside India yet.'}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field label="Name" error={problems.name}>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoComplete="off" />
          </Field>
          <Field
            label="Mobile number"
            error={problems.phone}
            hint={person?.phoneMasked ? 'You can’t see this number. Leave it empty to keep it.' : 'For example +91 98765 43210'}
          >
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="off" />
          </Field>
          {!person ? (
            <div className="grid gap-1">
              <Checkbox label="They are my customers or applied to us, and expect this call" checked={okToCall} onChange={(e) => setOkToCall(e.target.checked)} />
              <p className="m-0 pl-7 text-meta text-text-3">Leave it empty if you are not sure. We won’t call them until someone says yes. We keep the date and who said so.</p>
            </div>
          ) : null}
          <Field label="Email (optional)" error={problems.email}>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
          </Field>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field label="Language (optional)" error={problems.language}>
              <Select value={language} onChange={(e) => setLanguage(e.target.value)}>
                <option value="">Not set</option>
                {Object.entries(SCREENING_LANGUAGE_LABEL).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Time zone (optional)" hint="For example India time. Leave it empty if you are not sure." error={problems.timeZone}>
              <Input value={timeZone} onChange={(e) => setTimeZone(e.target.value)} autoComplete="off" />
            </Field>
          </div>
          <Field label="Tags (optional)" hint="Separate them with commas." error={problems.tags}>
            <Input value={tags} onChange={(e) => setTags(e.target.value)} autoComplete="off" />
          </Field>
          {(fields.data?.items ?? []).map((f) => (
            <Field key={f.key} label={`${f.label} (optional)`} error={problems[`fields.${f.key}`]}>
              {f.type === 'choice' || f.type === 'boolean' ? (
                <Select value={own[f.key] ?? ''} onChange={(e) => setOwn({ ...own, [f.key]: e.target.value })}>
                  <option value="">Not set</option>
                  {(f.type === 'boolean' ? ['yes', 'no'] : f.options).map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                  value={own[f.key] ?? ''}
                  onChange={(e) => setOwn({ ...own, [f.key]: e.target.value })}
                />
              )}
            </Field>
          ))}
          {problems.form ? <Alert kind="error" title={problems.form} /> : null}
          <DialogFooter className="bg-canvas sm:sticky sm:bottom-0 sm:-mb-6 sm:pb-6">
            <Button type="button" variant="secondary" disabled={save.isPending} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              {person ? 'Save' : 'Add person'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
