'use client';

/**
 * One person, opened from Contacts (/contacts/[id]): a side sheet on a desktop, the whole screen on a phone, like People's.
 * Their details, what they agreed to, a call button, and the timeline of everything that happened, newest first.
 */

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Phone } from 'lucide-react';
import { toast } from 'sonner';
import { RealCallsOff } from '@/components/calling/real-calls-off';
import { PrepareDownload } from '@/components/shared/prepare-download';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { SkeletonRows } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { useTelephony } from '@/features/telephony/use-telephony';
import { call, SCREENING_LANGUAGE_LABEL } from '@/lib/api';
import { ApiClientError, toUserMessage } from '@/lib/errors';
import { formatDuration, formatPhone, formatWhen } from '@/lib/format';
import { useMe } from '@/lib/use-me';
import { contactsKey, deleteContact, isPickedList, getContact, getTimeline, recordConsent, type Contact, type ContactField, type TimelineItem, listFields } from './api';
import { cantCallLabel, consentLine, consentQuestion, missingLine, outcomeLabel, phoneText, timelineText } from './labels';
import { PersonForm } from './person-form';
import { ConsentQuestion } from './consent-question';

interface AssistantChoice {
  id: string;
  name: string;
  direction?: string;
  callPurpose?: string | null;
  usesFields?: string[];
  publishedVersion: number | null;
}
const listAssistants = () => call<{ agents: AssistantChoice[] }>('/backend/agents');
const callPerson = (agentId: string, contactId: string) => call<unknown>(`/backend/agents/${agentId}/calls`, { method: 'POST', body: JSON.stringify({ contactId }) });

function SheetShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="sr-only">One person’s details, whether it is OK to call them, and their history.</SheetDescription>
        </SheetHeader>
        <SheetBody>{children}</SheetBody>
      </SheetContent>
    </Sheet>
  );
}

export function PersonSheet({
  contactId,
  can,
  neighbors,
  onOpenPerson,
  onClose,
}: {
  contactId: string;
  can: (permission: string) => boolean;
  neighbors: readonly string[];
  onOpenPerson: (id: string) => void;
  onClose: () => void;
}) {
  const person = useQuery({ queryKey: [...contactsKey, 'one', contactId], queryFn: () => getContact(contactId), retry: false });
  const at = neighbors.indexOf(contactId);

  if (person.error) {
    const missing = person.error instanceof ApiClientError && [400, 403, 404, 422].includes(person.error.status);
    const message = toUserMessage(person.error, 'open this person');
    return (
      <SheetShell title={missing ? 'We couldn’t find this person' : message.title} onClose={onClose}>
        <EmptyState
          title={missing ? 'They may have been removed' : message.title}
          description={missing ? 'This link may be out of date, or the person belongs to another company.' : message.detail}
          action={
            <Button variant="secondary" onClick={onClose}>
              Back to Contacts
            </Button>
          }
        />
      </SheetShell>
    );
  }
  if (!person.data) {
    return (
      <SheetShell title="Opening this person" onClose={onClose}>
        <SkeletonRows rows={4} />
      </SheetShell>
    );
  }
  const prev = at > 0 ? neighbors[at - 1] : undefined;
  const next = at >= 0 ? neighbors[at + 1] : undefined;
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle>{person.data.name}</SheetTitle>
          <SheetDescription>{phoneText(person.data, formatPhone)}</SheetDescription>
          {at >= 0 ? (
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" disabled={!prev} onClick={() => prev && onOpenPerson(prev)} aria-label="Previous person">
                <ChevronLeft aria-hidden strokeWidth={1.5} />
              </Button>
              <Button variant="secondary" size="sm" disabled={!next} onClick={() => next && onOpenPerson(next)} aria-label="Next person">
                <ChevronRight aria-hidden strokeWidth={1.5} />
              </Button>
            </div>
          ) : null}
        </SheetHeader>
        <SheetBody>
          <Loaded person={person.data} can={can} onClose={onClose} />
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

function Loaded({ person, can, onClose }: { person: Contact; can: (p: string) => boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const me = useMe();
  const timeline = useQuery({ queryKey: [...contactsKey, 'timeline', person.id], queryFn: () => getTimeline(person.id) });
  const fields = useQuery({ queryKey: [...contactsKey, 'fields'], queryFn: listFields });
  const assistants = useQuery({ queryKey: ['contact-call-assistants'], queryFn: listAssistants, enabled: can('calls.initiate') });
  const telephony = useTelephony();
  const callsOff = Boolean(telephony.data && !telephony.data.openOutbound);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [assistantId, setAssistantId] = useState('');
  const [asking, setAsking] = useState<string | null>(null);
  const [callError, setCallError] = useState('');
  const myName = me.data?.user.name ?? 'your team';

  const outgoing = (assistants.data?.agents ?? []).filter((a) => a.publishedVersion !== null && a.direction !== 'incoming');
  const callable = outgoing.filter((a) => a.callPurpose !== 'promotional');
  useEffect(() => {
    if (!assistantId && callable[0]) setAssistantId(callable[0].id);
  }, [assistantId, callable]);

  const first = person.name.split(' ')[0];
  const latestYes = timeline.data?.items.find((i): i is Extract<TimelineItem, { type: 'consent' }> => i.type === 'consent' && i.granted);
  const missing = missingLine(person, callable.find((a) => a.id === assistantId)?.usesFields);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: contactsKey });

  const place = useMutation({
    mutationFn: () => callPerson(assistantId, person.id),
    onSuccess: () => {
      setCallError('');
      toast.success(`Call to ${person.name} is lined up. History shows when it goes.`);
      refresh();
    },
    onError: (e) => {
      // No agreement, or one that ran out: ask once, then try again (G10).
      if (e instanceof ApiClientError && e.code === 'consent_required' && consentQuestion(e.reason)) return setAsking(e.reason);
      setCallError(toUserMessage(e, 'place this call').detail);
    },
  });

  const consent = useMutation({
    mutationFn: (granted: boolean) =>
      recordConsent(person.id, { granted, ...(granted ? { wording: `Confirmed by ${myName} when placing a call` } : {}) }),
    onSuccess: (_r, granted) => {
      refresh();
      if (granted) {
        setAsking(null);
        place.mutate();
      }
    },
    onError: (e) => toast.error(toUserMessage(e, 'save this answer').detail),
  });

  const remove = useMutation({
    mutationFn: () => deleteContact(person.id),
    onSuccess: () => {
      toast.success('Deleted');
      refresh();
      onClose();
    },
    onError: (e) => {
      setDeleting(false);
      toast.error(toUserMessage(e, 'delete this person').detail);
    },
  });

  const withdraw = useMutation({
    mutationFn: () => recordConsent(person.id, { granted: false }),
    onSuccess: () => {
      setStopping(false);
      refresh();
    },
    onError: (e) => toast.error(toUserMessage(e, 'save this').detail),
  });

  const defs = new Map<string, ContactField>((fields.data?.items ?? []).map((f) => [f.key, f]));
  const own = Object.entries(person.fields).filter(([k, v]) => defs.has(k) && v !== null && v !== '');

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap gap-2">
        {person.blocked ? <StatusBadge tone="danger">Do not call</StatusBadge> : null}
        {!person.callable ? <StatusBadge tone="neutral">{cantCallLabel(person)}</StatusBadge> : null}
        <StatusBadge tone={person.consent.service.state === 'given' ? 'success' : 'neutral'}>{consentLine(person)}</StatusBadge>
      </div>
      <p className="m-0 -mt-3 text-meta text-text-3">
        {person.consent.service.state === 'none'
          ? `We don’t know if ${first} said yes to calls. We will ask you before the first call. `
          : person.consent.service.state === 'given' && latestYes
            ? `${formatWhen(latestYes.at)}${latestYes.byName ? `, said by ${latestYes.byName}` : ''}${latestYes.wording ? `: ${latestYes.wording}` : ''}. `
            : ''}
        OK to call means they are your customer or applied to you, and expect this call.
      </p>
      {person.phoneNote ? <Alert kind="info" title={person.phoneNote} /> : null}

      {can('calls.initiate') && !person.blocked ? (
        <section aria-labelledby="call-h" className="grid gap-3 rounded-card-sm border border-border p-4">
          <h3 id="call-h" className="m-0 text-label font-medium text-text">
            Call {first}
          </h3>
          {person.consent.service.state === 'withdrawn' ? (
            <p className="m-0 text-body text-text-2">{first} asked us to stop. No assistant calls them.</p>
          ) : assistants.isPending ? (
            <p className="m-0 text-meta text-text-3">Loading your assistants…</p>
          ) : callable.length === 0 ? (
            <p className="m-0 text-meta text-text-3">
              You have no live assistant that makes calls yet. <Link href="/assistants">Make one on Assistants</Link>.
            </p>
          ) : (
            <>
              <Field label="Assistant to phone them">
                <Select value={assistantId} onChange={(e) => setAssistantId(e.target.value)}>
                  {callable.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              </Field>
              {callable.length < outgoing.length ? (
                <p className="m-0 text-meta text-text-3">Assistants that ask survey or feedback questions can be tried in your browser, but can’t call people yet.</p>
              ) : null}
              {missing ? <p className="m-0 text-meta text-text-2">{missing}</p> : null}
              {callsOff ? (
                <>
                  <RealCallsOff className="text-body" />
                  <div>
                    <Button asChild disabled={!assistantId}>
                      <Link href={`/assistants/${assistantId}/practice`}>
                        <Phone aria-hidden strokeWidth={1.5} />
                        Practise with {callable.find((a) => a.id === assistantId)?.name ?? 'it'}
                      </Link>
                    </Button>
                  </div>
                </>
              ) : (
                <div>
                  <Button loading={place.isPending} disabled={!assistantId || !person.callable} onClick={() => place.mutate()}>
                    <Phone aria-hidden strokeWidth={1.5} />
                    Call now
                  </Button>
                </div>
              )}
              {callError ? <Alert kind="error" title={callError} /> : null}
            </>
          )}
        </section>
      ) : null}

      <section aria-labelledby="details-h" className="grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 id="details-h" className="m-0 text-label font-medium text-text">
            Details
          </h3>
          {can('contacts.update') ? (
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
              Change details
            </Button>
          ) : null}
        </div>
        <dl className="m-0 grid gap-2 text-body">
          <Row label="Email" value={person.email} />
          <Row label="Language" value={person.language ? (SCREENING_LANGUAGE_LABEL as Record<string, string>)[person.language] ?? person.language : null} />
          <Row label="Time zone" value={person.timeZone} />
          <Row label="Tags" value={person.tags.join(', ')} />
          <Row label="Lists" value={person.lists.filter((l) => !isPickedList(l)).map((l) => l.name).join(', ')} />
          {own.map(([k, v]) => (
            <Row key={k} label={defs.get(k)!.label} value={v === true ? 'Yes' : v === false ? 'No' : String(v)} />
          ))}
        </dl>
        {!person.email && !person.language && !person.timeZone && !person.tags.length && !person.lists.filter((l) => !isPickedList(l)).length && !own.length ? (
          <p className="m-0 text-meta text-text-3">Nothing added yet.</p>
        ) : null}
        {person.consent.service.state === 'given' && can('contacts.update') ? (
          <div>
            <Button variant="secondary" size="sm" loading={withdraw.isPending} onClick={() => setStopping(true)}>
              They asked us to stop
            </Button>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="timeline-h" className="grid gap-2">
        <h3 id="timeline-h" className="m-0 text-label font-medium text-text">
          History
        </h3>
        {timeline.isError ? (
          <Alert kind="error" title={toUserMessage(timeline.error, 'load their history').title} />
        ) : !timeline.data ? (
          <SkeletonRows rows={3} />
        ) : timeline.data.items.length === 0 ? (
          <p className="m-0 text-meta text-text-3">Nothing yet. Their calls and their answers about being called show here.</p>
        ) : (
          <ol className="m-0 grid list-none gap-3 p-0">
            {timeline.data.items.map((item, i) => (
              <TimelineRow key={i} item={item} canOpenCall={can('calls.read')} />
            ))}
          </ol>
        )}
      </section>

      {can('contacts.export') ? (
        <PrepareDownload request={{ href: `/backend/exports/contact/${person.id}`, fileName: `${person.name.replace(/[^\w]+/g, '-').toLowerCase() || 'person'}.json` }} label="Download everything about this person" />
      ) : null}

      {can('contacts.delete') ? (
        <div>
          <Button variant="destructive-secondary" size="sm" onClick={() => setDeleting(true)}>
            Delete this person
          </Button>
        </div>
      ) : null}

      {editing ? <PersonForm open onOpenChange={setEditing} person={person} /> : null}
      <ConsentQuestion reason={asking} busy={consent.isPending} onAnswer={(yes) => (yes ? consent.mutate(true) : setAsking(null))} />
      <ConfirmDialog
        open={stopping}
        onOpenChange={(open) => !open && !withdraw.isPending && setStopping(false)}
        tone="danger"
        title={`Stop calling ${person.name}?`}
        body="We record that they asked us to stop. No assistant calls them until someone records a new yes."
        confirmLabel="Stop calling them"
        cancelLabel="Keep as it is"
        busy={withdraw.isPending}
        onConfirm={() => withdraw.mutate()}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={(open) => !open && !remove.isPending && setDeleting(false)}
        tone="danger"
        title={`Delete ${person.name}?`}
        body="Their recordings, what was said, summaries, saved answers and lists are removed. Their calls stay as rows with no name or number, so your totals don’t change. If they are on your do-not-call list, they stay on it. You can’t undo this."
        confirmLabel="Delete this person"
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-2">
      <dt className="text-meta text-text-3">{label}</dt>
      <dd className="m-0 [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}

function TimelineRow({ item, canOpenCall }: { item: TimelineItem; canOpenCall: boolean }) {
  const result = item.type === 'call' ? outcomeLabel(item.outcome ?? item.failureReason) : '';
  return (
    <li className="grid gap-0.5 border-l-2 border-border pl-3">
      <span className="text-meta text-text-3">{formatWhen(item.at)}</span>
      <span className="text-body text-text">{timelineText(item)}</span>
      {item.type === 'call' ? (
        <span className="flex flex-wrap items-center gap-x-3 text-meta text-text-2">
          {result ? <span>{result}</span> : null}
          {item.seconds ? <span>{formatDuration(item.seconds)}</span> : null}
          {canOpenCall ? (
            <Link href={`/calls/${item.callId}`} className="font-medium text-text underline underline-offset-4">
              Open call
            </Link>
          ) : null}
          {canOpenCall && item.hasTranscript ? <span>What was said</span> : null}
          {canOpenCall && item.hasRecording ? <span>Recording</span> : null}
        </span>
      ) : item.type === 'consent' && item.wording ? (
        <span className="text-meta text-text-2">
          {item.wording}
          {item.byName ? ` · ${item.byName}` : ''}
        </span>
      ) : null}
    </li>
  );
}
