'use client';

/** Email templates, under the Email row. They can be written now; nothing is sent until email is connected. */

import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Mail, Pencil, Plus, Trash2 } from 'lucide-react';
import { sayOf } from '@/components/assistants/assistants-api';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { GuardedDialog } from './guarded-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { IconButton } from '@/components/ui/icon-button';
import { Field, Input, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { SkeletonRows } from '@/components/ui/skeleton';
import { ListCell, ListRow, ListRowPrimary, ListRows } from '@/components/ui/strip';
import { ApiClientError } from '@/lib/errors';
import {
  TEMPLATES_KEY,
  createTemplate,
  deleteTemplate,
  listTemplates,
  updateTemplate,
  type EmailTemplate,
  type EmailTemplateBody,
} from './api';

type Can = (permission: string) => boolean;
const EMPTY: EmailTemplateBody = { name: '', subject: '', body: '', sendTo: 'caller_address', teamAddress: null };

export function EmailTemplates({ can }: { can: Can }) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: TEMPLATES_KEY, queryFn: listTemplates });
  const [editing, setEditing] = useState<EmailTemplate | 'new' | null>(null);
  const [deleting, setDeleting] = useState<EmailTemplate | null>(null);
  const remove = useMutation({
    mutationFn: (t: EmailTemplate) => deleteTemplate(t.id),
    onSuccess: (_, t) => {
      toast.success(`Deleted “${t.name}”.`);
      setDeleting(null);
      void queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY });
    },
  });
  const items = query.data?.items ?? [];
  if (query.isError && !query.data) return <Alert kind="error">{sayOf(query.error, 'load your email templates')}</Alert>;
  return (
    <section aria-labelledby="email-templates-head" className="space-y-3 pt-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 id="email-templates-head" className="m-0 text-title font-semibold text-text">
            Email templates
          </h3>
          <p className="mb-0 mt-1 max-w-[65ch] text-text-2">
            Sending email is not switched on yet. You can write templates now, and nothing is sent until it is.
          </p>
        </div>
        {can('integrations.create') ? (
          <Button variant="secondary" size="sm" onClick={() => setEditing('new')}>
            <Plus aria-hidden strokeWidth={1.5} />
            Add a template
          </Button>
        ) : null}
      </div>
      {!query.data ? (
        <SkeletonRows rows={2} />
      ) : items.length === 0 ? (
        <EmptyState
          headingLevel={3}
          className="rounded-card border border-border bg-canvas"
          icon={<Mail aria-hidden strokeWidth={1.5} />}
          title="No email templates yet"
          description="A template is an email an assistant can send after a call, such as a booking confirmation."
        />
      ) : (
        <ListRows aria-labelledby="email-templates-head">
          {items.map((t) => (
            <ListRow key={t.id}>
              <ListRowPrimary
                title={t.name}
                meta={`${t.subject} · to ${t.sendTo === 'caller_address' ? 'the address the caller gives' : (t.teamAddress ?? 'a team address')}`}
                onOpen={can('integrations.update') ? () => setEditing(t) : undefined}
              />
              <ListCell kind="actions">
                {can('integrations.update') ? (
                  <IconButton size="sm" variant="quiet" label={`Edit ${t.name}`} onClick={() => setEditing(t)}>
                    <Pencil aria-hidden strokeWidth={1.5} />
                  </IconButton>
                ) : null}
                {can('integrations.delete') ? (
                  <IconButton size="sm" variant="quiet" label={`Delete ${t.name}`} onClick={() => setDeleting(t)}>
                    <Trash2 aria-hidden strokeWidth={1.5} />
                  </IconButton>
                ) : null}
              </ListCell>
            </ListRow>
          ))}
        </ListRows>
      )}
      {editing ? (
        <GuardedDialog key={editing === 'new' ? 'new' : editing.id} onClose={() => setEditing(null)}>
          {(g) => <TemplateForm template={editing === 'new' ? null : editing} onDone={() => setEditing(null)} {...g} />}
        </GuardedDialog>
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && !remove.isPending && setDeleting(null)}
        tone="danger"
        title={`Delete “${deleting?.name ?? ''}”?`}
        body="Assistants can no longer send it. This can’t be undone."
        confirmLabel="Delete template"
        busy={remove.isPending}
        error={remove.isError ? sayOf(remove.error, 'delete the template') : null}
        onConfirm={() => deleting && remove.mutate(deleting)}
      />
    </section>
  );
}

function TemplateForm({ template, onDone, onDirty, onCancel }: { template: EmailTemplate | null; onDone: () => void; onDirty: (dirty: boolean) => void; onCancel: () => void }) {
  const queryClient = useQueryClient();
  const [start] = useState<EmailTemplateBody>(template ? { name: template.name, subject: template.subject, body: template.body, sendTo: template.sendTo, teamAddress: template.teamAddress } : EMPTY);
  const [v, setV] = useState<EmailTemplateBody>(start);
  const changed = JSON.stringify(v) !== JSON.stringify(start);
  useEffect(() => onDirty(changed), [changed, onDirty]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<EmailTemplateBody>) => {
    setV((x) => ({ ...x, ...patch }));
    setErrors({});
    setGeneral(null);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    const own: Record<string, string> = {};
    if (!v.name.trim()) own.name = 'Give the template a name.';
    if (!v.subject.trim()) own.subject = 'Write a subject line.';
    if (!v.body.trim()) own.body = 'Write the email.';
    if (v.sendTo === 'team_address' && !v.teamAddress?.trim()) own.teamAddress = 'Enter the address it goes to.';
    if (Object.keys(own).length) return setErrors(own);
    setBusy(true);
    try {
      const body = { ...v, name: v.name.trim(), teamAddress: v.sendTo === 'team_address' ? (v.teamAddress ?? '').trim() : null };
      if (template) await updateTemplate(template.id, body);
      else await createTemplate(body);
      toast.success(template ? 'Template saved.' : 'Template added.');
      void queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY });
      onDone();
    } catch (e) {
      const fields = e instanceof ApiClientError ? e.fieldErrors : [];
      if (fields.length) setErrors(Object.fromEntries(fields.map((f) => [f.field, f.message])));
      else setGeneral(sayOf(e, 'save the template'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{template ? 'Edit template' : 'Add a template'}</DialogTitle>
        <DialogDescription>
          Use {'{{first_name}}'}, {'{{name}}'} or {'{{company}}'} where the person’s details go. Never ask the caller for a code, a PIN, a password or a card number.
        </DialogDescription>
      </DialogHeader>
      <Field label="Name" error={errors.name} hint="Only you see this.">
        <Input value={v.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="Subject" error={errors.subject}>
        <Input value={v.subject} maxLength={150} onChange={(e) => set({ subject: e.target.value })} />
      </Field>
      <Field label="Email" error={errors.body}>
        <Textarea rows={6} value={v.body} maxLength={2000} onChange={(e) => set({ body: e.target.value })} />
      </Field>
      <div className="grid gap-1.5">
        <span aria-hidden className="text-label font-medium text-text">
          Send it to
        </span>
        <Segmented
          label="Send it to"
          value={v.sendTo}
          onValueChange={(sendTo) => set({ sendTo })}
          options={[
            { value: 'caller_address', label: 'The caller’s address' },
            { value: 'team_address', label: 'A team address' },
          ]}
        />
      </div>
      {v.sendTo === 'team_address' ? (
        <Field label="Team address" error={errors.teamAddress}>
          <Input type="email" inputMode="email" value={v.teamAddress ?? ''} onChange={(e) => set({ teamAddress: e.target.value })} />
        </Field>
      ) : null}
      {general ? <Alert kind="error">{general}</Alert> : null}
      <DialogFooter>
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" loading={busy}>
          {template ? 'Save template' : 'Add template'}
        </Button>
      </DialogFooter>
    </form>
  );
}
