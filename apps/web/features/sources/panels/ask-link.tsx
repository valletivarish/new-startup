'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { CopyField } from '@/components/ui/copy-field';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { call } from '@/lib/api';
import { toUserMessage, type UserMessage } from '@/lib/errors';
import { formatWhen } from '@/lib/format';
import type { PanelProps } from '../contract';

const createLink = (jobId: string, fullName?: string) =>
  call<{ url: string; expiresAt: string }>(`/backend/v1/jobs/${encodeURIComponent(jobId)}/candidate-links`, {
    method: 'POST',
    body: JSON.stringify(fullName ? { fullName } : {}),
  });

/** A one-use link the candidate opens to give their own number and pick when to be called. */
export default function AskLinkPanel({ open, onOpenChange, jobId, jobTitle }: PanelProps) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<UserMessage | null>(null);
  const [made, setMade] = useState<{ url: string; expiresAt: string; name: string } | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const { url, expiresAt } = await createLink(jobId, name.trim() || undefined);
      setMade({ url, expiresAt, name: name.trim() });
    } catch (e) {
      setFailure(toUserMessage(e, 'make this link'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (!next) {
          setMade(null);
          setName('');
          setFailure(null);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="w-[min(30rem,calc(100vw-2rem))]">
        <DialogHeader>
          <DialogTitle>Send a link to the candidate</DialogTitle>
          <DialogDescription>
            They open it, enter their own name and mobile number, agree to be called, and pick when. They join{' '}
            {jobTitle}. Each link works once.
          </DialogDescription>
        </DialogHeader>
        {made ? (
          <div className="grid gap-3">
            <CopyField label={made.name ? `Link for ${made.name}` : 'Link for the candidate'} value={made.url} />
            <p className="m-0 text-meta text-text-3">Expires {formatWhen(made.expiresAt)}.</p>
          </div>
        ) : (
          <form id="ask-link-form" noValidate onSubmit={(e) => void submit(e)} className="grid gap-4">
            {failure ? (
              <Alert kind="error" title={failure.title}>
                {failure.detail}
              </Alert>
            ) : null}
            <Field label="Their name (optional)" hint="Fills in their name on the form. They can change it.">
              <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
            </Field>
          </form>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="secondary" disabled={busy}>
              {made ? 'Done' : 'Cancel'}
            </Button>
          </DialogClose>
          {made ? (
            <Button
              type="button"
              onClick={() => {
                setMade(null);
                setName('');
              }}
            >
              Make another link
            </Button>
          ) : (
            <Button type="submit" form="ask-link-form" loading={busy}>
              Make a link
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
