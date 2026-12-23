'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listAssistants, sayOf } from '@/components/assistants/assistants-api';
import { contactsKey, isPickedList, listLists } from '@/components/contacts/api';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ErrorState } from '@/components/ui/error-state';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { toUserMessage } from '@/lib/errors';
import { createCampaign } from './api';
import { peopleWord } from './words';

/** Name it, pick a live assistant and the lists to call. Makes the draft and opens it on Set up. Copies NewAssistantDialog. */
export function NewCampaignDialog({ open, onOpenChange, listId, picked }: { open: boolean; onOpenChange: (open: boolean) => void; listId?: string | null; picked?: number | null }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [agentId, setAgentId] = useState('');
  const [lists, setLists] = useState<string[]>([]);
  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const assistants = useQuery({ queryKey: ['assistants', { archived: false }], queryFn: () => listAssistants(false), enabled: open });
  const all = useQuery({ queryKey: [...contactsKey, 'lists'], queryFn: listLists, enabled: open });
  // Outgoing and published only: an assistant that answers calls, or has no live version, cannot call anyone.
  const calling = (assistants.data?.agents ?? []).filter((a) => a.direction === 'outgoing');
  const choices = calling.filter((a) => a.status === 'published');
  const waiting = calling.find((a) => a.status !== 'published');
  const paused = waiting?.status === 'paused';
  // The lists Contacts makes for "Call these people" are not shown again later, only the one just made.
  const found = (all.data?.items ?? []).filter((l) => !isPickedList(l) || l.id === listId);

  // Opened from a list ("Start a campaign"): that list is ticked. One assistant to choose from is chosen.
  useEffect(() => {
    if (open && listId) setLists((l) => (l.includes(listId) ? l : [listId]));
  }, [open, listId]);
  useEffect(() => {
    if (choices.length === 1 && !agentId) setAgentId(choices[0]!.id);
  }, [choices, agentId]);

  function close(next: boolean) {
    if (!next) {
      setName('');
      setAgentId('');
      setLists([]);
      setNameError(null);
      setFormError(null);
    }
    onOpenChange(next);
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setNameError('Give the campaign a name.');
    if (trimmed.length > 100) return setNameError('A name can be up to 100 characters.');
    if (!agentId) return setFormError('Choose an assistant.');
    if (lists.length === 0) return setFormError('Choose at least one list.');
    setBusy(true);
    setNameError(null);
    setFormError(null);
    try {
      const made = await createCampaign({ name: trimmed, agentId, listIds: lists });
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      close(false);
      router.push(`/campaigns/${made.id}/setup`);
    } catch (e) {
      setFormError(sayOf(e, 'create the campaign'));
    } finally {
      setBusy(false);
    }
  }

  const failed = assistants.isError ? assistants : all.isError ? all : null;
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && close(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create a campaign</DialogTitle>
          <DialogDescription>{picked ? 'A campaign calls the people you picked. Nobody is called until you start it.' : 'A campaign calls everyone on a list. Nobody is called until you start it.'}</DialogDescription>
        </DialogHeader>
        {failed ? (
          <ErrorState
            title={toUserMessage(failed.error, 'load your assistants and lists').title}
            cause={toUserMessage(failed.error, 'load your assistants and lists').detail}
            onRetry={() => void Promise.all([assistants.refetch(), all.refetch()])}
            retrying={assistants.isFetching || all.isFetching}
          />
        ) : !assistants.data || !all.data ? (
          <div className="grid gap-3" aria-busy>
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-24 w-full" />
            <p role="status" className="m-0 text-meta text-text-3">Getting your assistants and people…</p>
          </div>
        ) : (
          <form onSubmit={create} noValidate className="grid gap-5">
            <Field label="Name" error={nameError} hint="Only you and your team see it. For example, December reminders.">
              <Input
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (nameError) setNameError(null);
                }}
                maxLength={100}
                autoComplete="off"
                autoFocus
              />
            </Field>
            {choices.length === 0 ? (
              <Alert
                kind="info"
                title={waiting ? `${waiting.name} ${paused ? 'is paused' : 'is not live yet'}` : 'You need an assistant that calls people'}
                action={
                  <Button asChild variant="secondary" size="sm">
                    <Link href={waiting ? `/assistants/${waiting.id}/setup` : '/assistants'}>{waiting ? (paused ? `Switch ${waiting.name} back on` : `Make ${waiting.name} live`) : 'Make your first assistant'}</Link>
                  </Button>
                }
              >
                {waiting ? 'An assistant has to be live before a campaign can use it.' : 'An assistant makes the calls. It has to be live before a campaign can use it.'}
              </Alert>
            ) : (
              <Field label="Assistant" hint="Only live assistants that call people are listed.">
                <Select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                  <option value="">Choose an assistant</option>
                  {choices.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {picked && listId ? (
              <p className="m-0 text-body text-text">{`Call the ${peopleWord(picked)} you picked.`}</p>
            ) : found.length === 0 ? (
              <Alert
                kind="info"
                title="You need a list of people"
                action={
                  <Button asChild variant="secondary" size="sm">
                    <Link href="/contacts">Go to Contacts</Link>
                  </Button>
                }
              >
                A list is a group of people you call together. Add people in Contacts, then put them on a list.
              </Alert>
            ) : (
              <fieldset className="m-0 grid gap-1 border-0 p-0">
                <legend className="mb-1 text-label font-medium text-text">Call these lists</legend>
                <div className="max-h-56 overflow-y-auto rounded-input border border-border px-3 py-1">
                  {found.map((l) => (
                    <Checkbox
                      key={l.id}
                      className="w-full"
                      checked={lists.includes(l.id)}
                      onChange={(e) => setLists((x) => (e.target.checked ? [...x, l.id] : x.filter((i) => i !== l.id)))}
                      label={
                        <span>
                          {l.name} <span className="text-text-3">· {peopleWord(l.count)}</span>
                        </span>
                      }
                    />
                  ))}
                </div>
                <p className="m-0 text-meta text-text-3">You can leave people out, and change all of this, on the next page.</p>
              </fieldset>
            )}
            {formError ? <Alert kind="error">{formError}</Alert> : null}
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="secondary" disabled={busy}>
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" loading={busy} disabled={choices.length === 0 || found.length === 0}>
                Create campaign
              </Button>
              {choices.length === 0 || (found.length === 0 && !picked) ? (
                <p className="m-0 basis-full text-meta text-text-3">{choices.length === 0 ? (waiting ? `Create campaign is grey until ${waiting.name} is ${paused ? 'back on' : 'live'}.` : 'Create campaign is grey until you have an assistant.') : 'Create campaign is grey until you have a list.'}</p>
              ) : null}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
