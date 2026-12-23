'use client';

import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { getOrganizationSettings, updateOrganizationSettings } from '@/lib/api';
import { messageText, toUserMessage } from '@/lib/errors';
import { SettingsCard } from './sections';

/** Standard GSM forwarding codes; most Indian carriers accept them. */
export const FORWARDING_CODES = [
  { when: 'All calls', code: (n: string) => `**21*${n}#`, off: '##21#' },
  { when: 'Only when you’re busy', code: (n: string) => `**67*${n}#`, off: '##67#' },
  { when: 'Only when nobody answers', code: (n: string) => `**61*${n}#`, off: '##61#' },
] as const;

/** What the codes show before HRVoice has given a number: real digits, so the pattern is clear. */
const EXAMPLE_TARGET = '+918069000001';

/** A code as a tel: link, so a phone opens its dialler with the code filled in (# must be escaped). */
const dial = (code: string) => `tel:${code.replace(/#/g, '%23')}`;

/**
 * The company keeps the number it already gives out and forwards it to HRVoice. Callers keep
 * ringing the same number; the number HRVoice assigns is only where the forward goes.
 */
export function IncomingCalls({ canEdit }: { canEdit: boolean }) {
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ['organization-settings'], queryFn: getOrganizationSettings });
  const saved = settings.data?.companyNumber ?? '';
  const target = settings.data?.incomingNumber ?? null;
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const value = draft ?? saved;
  const changed = draft !== null && draft.trim() !== saved;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!canEdit || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await updateOrganizationSettings({ companyNumber: value.trim() || null });
      queryClient.setQueryData(['organization-settings'], next);
      setDraft(null);
      toast.success(next.companyNumber ? `Saved. ${next.companyNumber} is your number.` : 'Number removed.');
    } catch (e) {
      setError(messageText(toUserMessage(e, 'save your number')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      title="Your phone number"
      description="Keep the number you already give out and forward it to HRVoice. HRVoice then answers your calls at any hour."
      onSubmit={canEdit ? (event) => void save(event) : undefined}
      footer={
        canEdit ? (
          <Button type="submit" loading={busy} disabled={!changed}>
            Save number
          </Button>
        ) : null
      }
    >
      <Field
        label="Your business number"
        hint="The number people ring today. They keep ringing it."
        error={error}
      >
        <Input
          value={value}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
          inputMode="tel"
          autoComplete="tel"
          placeholder="080 4123 4567"
          maxLength={32}
          readOnly={!canEdit}
          data-testid="company-number"
        />
      </Field>

      <div className="space-y-2">
        <p className="m-0 font-medium">
          {target ? (
            <>
              Forward it to this number: <span className="font-mono" data-testid="incoming-number">{target}</span>
            </>
          ) : (
            <span className="font-normal text-text-2" data-testid="incoming-number">
              Your forwarding number will appear here when real calls are switched on for you.
            </span>
          )}
        </p>
        <details>
        <summary className="cursor-pointer text-sm font-medium text-text underline underline-offset-4">How to forward your number</summary>
        <p className="m-0 mt-2 text-sm text-text-2">
          Dial one of these from the phone that has your business number. {target ? '' : `The number after the stars is only an example. Yours will be the number above. `}These are the usual codes in India; your phone company can confirm them.
        </p>
        <ul className="m-0 mt-2 list-none space-y-1 p-0">
          {FORWARDING_CODES.map((f) => {
            const code = f.code(target ?? EXAMPLE_TARGET);
            return (
              <li key={f.when} className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span>{f.when}</span>
                <span className="font-mono text-sm">
                  {target ? <a href={dial(code)}>{code}</a> : code}{' '}
                  <span className="text-text-2">(stop: {f.off})</span>
                </span>
              </li>
            );
          })}
        </ul>
        </details>
        <details>
          <summary className="cursor-pointer text-sm font-medium text-text underline underline-offset-4">What callers hear</summary>
          <p className="m-0 mt-2 text-sm text-text-2">
            Someone HRVoice has called, or has a call waiting for, goes straight into that call. Everyone else is answered as set above, if you have switched that on.
          </p>
        </details>
      </div>
    </SettingsCard>
  );
}
