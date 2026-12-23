'use client';

/** Secrets: a password or token an action sends to your own system. Saved once, never shown again, replaced or deleted here. */

import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { sayOf } from '@/components/assistants/assistants-api';
import { SectionHead } from '@/components/settings/sections';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { GuardedDialog } from './guarded-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { IconButton } from '@/components/ui/icon-button';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { ListCell, ListRow, ListRowPrimary, ListRows } from '@/components/ui/strip';
import { ApiClientError, toUserMessage } from '@/lib/errors';
import { formatWhen } from '@/lib/format';
import { SECRETS_KEY, createSecret, deleteSecret, listSecrets, replaceSecret, type Secret, type SecretKind } from './api';
import { SECRET_KIND_LABEL, listNames, plainName, secretUsedText } from './words';

type Can = (permission: string) => boolean;
const NOT_SET_UP = ['secrets', 'not-set-up'] as const;
export const NOT_SET_UP_TEXT = 'Secrets are not set up on this server yet.';

/** True once a save was refused because this server has no key for secrets. Said once, in one place. */
export function useSecretsNotSetUp(): boolean {
  return useQuery({ queryKey: NOT_SET_UP, queryFn: () => false, initialData: false, staleTime: Infinity }).data;
}

const isNotSetUp = (e: unknown) => e instanceof ApiClientError && e.status === 503;

export function SecretsPart({ can }: { can: Can }) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: SECRETS_KEY, queryFn: listSecrets });
  const notSetUp = useSecretsNotSetUp();
  const [dialog, setDialog] = useState<'new' | Secret | null>(null);
  const [deleting, setDeleting] = useState<Secret | null>(null);
  const remove = useMutation({
    mutationFn: (s: Secret) => deleteSecret(s.id),
    onSuccess: (_, s) => {
      toast.success(`Deleted “${s.name}”.`);
      setDeleting(null);
      void queryClient.invalidateQueries({ queryKey: SECRETS_KEY });
    },
  });
  const secrets = query.data?.secrets ?? [];
  const refused = deleting && remove.isError && remove.error instanceof ApiClientError && remove.error.status === 409;
  return (
    <section aria-labelledby="secrets-head" className="space-y-4">
      <SectionHead
        id="secrets-head"
        title="Passwords for your systems"
        count={query.data ? secrets.length : undefined}
        description="The password or token your own system asks for (a secret). HRVoice keeps it safe and sends it with an action. Once saved, nobody can read it again."
        actions={
          can('integrations.create') && !notSetUp ? (
            <Button variant="secondary" onClick={() => setDialog('new')}>
              <Plus aria-hidden strokeWidth={1.5} />
              Save a secret
            </Button>
          ) : null
        }
      />
      {notSetUp ? <Alert kind="info">{NOT_SET_UP_TEXT} Ask whoever looks after your account to set them up, then try again.</Alert> : null}
      {query.isError && !query.data ? (
        <ErrorState
          title={toUserMessage(query.error, 'load your secrets').title}
          cause={toUserMessage(query.error, 'load your secrets').detail}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : !query.data ? (
        <SkeletonRows rows={2} />
      ) : secrets.length === 0 ? (
        <EmptyState
          headingLevel={3}
          className="rounded-card border border-border bg-canvas"
          icon={<KeyRound aria-hidden strokeWidth={1.5} />}
          title="No passwords saved yet"
          description="Save one when your system asks for a password or token. You choose it when you add an action."
        />
      ) : (
        <ListRows
          aria-labelledby="secrets-head"
          columns="minmax(0,1.2fr) minmax(0,0.9fr) minmax(0,0.9fr) minmax(0,1.2fr) auto"
          header={
            <>
              <span>Name</span>
              <span>Kind</span>
              <span>Last changed</span>
              <span>Used by</span>
              <span className="sr-only">Actions</span>
            </>
          }
        >
          {secrets.map((s) => (
            <ListRow key={s.id}>
              <ListRowPrimary title={s.name} />
              <ListCell className="text-meta">{SECRET_KIND_LABEL[s.kind]}</ListCell>
              <ListCell className="text-meta tabular-nums">{formatWhen(s.updatedAt)}</ListCell>
              <ListCell className="text-meta">{secretUsedText(s.usedBy)}</ListCell>
              <ListCell kind="actions">
                {can('integrations.update') && !notSetUp ? (
                  <IconButton size="sm" variant="quiet" label={`Replace ${s.name}`} onClick={() => setDialog(s)}>
                    <RefreshCw aria-hidden strokeWidth={1.5} />
                  </IconButton>
                ) : null}
                {/* One in use can’t be deleted: the Used by column says who uses it. */}
                {can('integrations.delete') && s.usedBy.length === 0 ? (
                  <IconButton
                    size="sm"
                    variant="quiet"
                    label={`Delete ${s.name}`}
                    onClick={() => {
                      remove.reset();
                      setDeleting(s);
                    }}
                  >
                    <Trash2 aria-hidden strokeWidth={1.5} />
                  </IconButton>
                ) : null}
              </ListCell>
            </ListRow>
          ))}
        </ListRows>
      )}
      {dialog ? (
        <GuardedDialog onClose={() => setDialog(null)}>
          {(g) => <SecretForm secret={dialog === 'new' ? null : dialog} onDone={() => setDialog(null)} {...g} />}
        </GuardedDialog>
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && !remove.isPending && setDeleting(null)}
        tone="danger"
        title={`Delete “${deleting?.name ?? ''}”?`}
        body={
          deleting?.usedBy.length
            ? `${listNames(deleting.usedBy.map((u) => plainName(u.name)), 5)} ${deleting.usedBy.length === 1 ? 'uses' : 'use'} it. A secret in use can’t be deleted: change those actions first.`
            : 'Actions can no longer use it. This can’t be undone.'
        }
        confirmLabel="Delete secret"
        busy={remove.isPending}
        error={remove.isError ? (refused ? 'It is still in use, so it was not deleted.' : sayOf(remove.error, 'delete the secret')) : null}
        onConfirm={() => deleting && remove.mutate(deleting)}
      />
    </section>
  );
}

/** Save a new secret (secret null) or replace one's value. `onCreated` hands the new one back, for the action form. */
export function SecretForm({
  secret,
  onDone,
  onCreated,
  onDirty,
  onCancel = onDone,
}: {
  secret: Secret | null;
  onDone: () => void;
  onCreated?: (s: Secret) => void;
  onDirty?: (dirty: boolean) => void;
  onCancel?: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<SecretKind>('bearer');
  const [username, setUsername] = useState('');
  const [value, setValue] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const k = secret?.kind ?? kind;
  const typed = Boolean(name || username || value);
  useEffect(() => onDirty?.(typed), [typed, onDirty]);
  const edit = <T,>(set: (x: T) => void) => (x: T) => {
    set(x);
    setErrors({});
    setGeneral(null);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    const own: Record<string, string> = {};
    if (!secret && !name.trim()) own.name = 'Give the secret a name, like “Order system key”.';
    if (!value) own.value = 'Type the value to save.';
    if (k === 'basic' && !username.trim()) own.username = 'Type the user name.';
    if (Object.keys(own).length) return setErrors(own);
    setBusy(true);
    try {
      const extra = k === 'basic' ? { username: username.trim() } : {};
      const saved = secret ? await replaceSecret(secret.id, { value, ...extra }) : await createSecret({ name: name.trim(), kind, value, ...extra });
      setValue('');
      toast.success(secret ? 'Replaced. The old value stopped working at once.' : 'Saved. Only its name shows from now on.');
      void queryClient.invalidateQueries({ queryKey: SECRETS_KEY });
      onCreated?.(saved);
      onDone();
    } catch (e) {
      if (isNotSetUp(e)) {
        queryClient.setQueryData(NOT_SET_UP, true);
        setValue('');
        onDone();
        return;
      }
      const fields = e instanceof ApiClientError ? e.fieldErrors : [];
      if (fields.length) setErrors(Object.fromEntries(fields.map((f) => [f.field, f.message])));
      else setGeneral(sayOf(e, 'save the secret'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{secret ? `Replace “${secret.name}”` : 'Save a secret'}</DialogTitle>
        <DialogDescription>
          {secret ? 'The new value takes over at once. The old one is gone.' : 'You type the value once. After you save it, only its name shows.'}
        </DialogDescription>
      </DialogHeader>
      {secret ? null : (
        <>
          <Field label="Name" error={errors.name} hint="Only you see this. Name it after the system it is for.">
            <Input value={name} maxLength={60} autoComplete="off" placeholder="Order system key" onChange={(e) => edit(setName)(e.target.value)} />
          </Field>
          <Field label="What kind is it" hint={kind === 'bearer' ? 'A single token your system accepts.' : kind === 'header' ? 'A single value your system reads from a named header.' : 'A user name and a password.'}>
            <Select value={kind} onChange={(e) => edit(setKind)(e.target.value as SecretKind)}>
              {(Object.keys(SECRET_KIND_LABEL) as SecretKind[]).map((x) => (
                <option key={x} value={x}>
                  {SECRET_KIND_LABEL[x]}
                </option>
              ))}
            </Select>
          </Field>
        </>
      )}
      {k === 'basic' ? (
        <Field label="User name" error={errors.username}>
          <Input value={username} autoComplete="off" onChange={(e) => edit(setUsername)(e.target.value)} />
        </Field>
      ) : null}
      <Field label={k === 'basic' ? 'Password' : 'Value'} error={errors.value} hint="It is hidden as you type and is never shown again.">
        <Input type="password" autoComplete="new-password" value={value} onChange={(e) => edit(setValue)(e.target.value)} />
      </Field>
      {general ? <Alert kind="error">{general}</Alert> : null}
      <DialogFooter>
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" loading={busy}>
          {secret ? 'Replace secret' : 'Save secret'}
        </Button>
      </DialogFooter>
    </form>
  );
}
