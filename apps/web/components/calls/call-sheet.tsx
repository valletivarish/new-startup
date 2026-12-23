'use client';

/**
 * One call, opened from Calls (/calls/[id]): who, the assistant and its version, the result, what was said and saved, what the
 * assistant did, and what it cost in minutes and rupees. The transcript and the recording are there only for people who may
 * open them; for everyone else there is no link at all.
 */

import { useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, PhoneOff } from 'lucide-react';
import { AnswersList, type Answer } from '@/components/shared/answers-list';
import { RecordingPlayer, type RecordingPlayerHandle } from '@/components/shared/recording-player';
import { TranscriptCard, toTranscriptTurns } from '@/components/shared/transcript';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { EmptyState } from '@/components/ui/empty-state';
import { Alert } from '@/components/ui/notice';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { SkeletonRows } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { endVoiceSession } from '@/lib/api';
import { ApiClientError, toUserMessage } from '@/lib/errors';
import { OUTCOME_TONE, outcomeKey } from '@/components/connections/words';
import { formatDuration, formatPhone, formatWhen, INDIA_TIME } from '@/lib/format';
import { toPublicId } from '@/lib/public-id';
import { FollowUp } from './follow-up';
import { callsKey, getCall, getTranscript, recordingUrl, type CallDetail } from './api';
import { actionName, actionText, bookingLines, fieldName, notConfirmedText, sourceText, flagText, GROUP_TONE, minutesText, numberText, resultText, rupeesText, savedText, whoText } from './labels';

function SheetShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="sr-only">One call: what was said, the result and the cost.</SheetDescription>
        </SheetHeader>
        <SheetBody>{children}</SheetBody>
      </SheetContent>
    </Sheet>
  );
}

export function CallSheet({
  callId,
  can,
  neighbors,
  onOpenCall,
  onClose,
}: {
  callId: string;
  can: (permission: string) => boolean;
  neighbors: readonly string[];
  onOpenCall: (id: string) => void;
  onClose: () => void;
}) {
  const call = useQuery({ queryKey: [...callsKey, 'one', callId], queryFn: () => getCall(callId), retry: false, refetchInterval: (q) => (q.state.data?.live ? 5000 : false) });

  if (call.error) {
    const missing = call.error instanceof ApiClientError && [400, 403, 404, 422].includes(call.error.status);
    const message = toUserMessage(call.error, 'open this call');
    return (
      <SheetShell title={missing ? 'We couldn’t find this call' : message.title} onClose={onClose}>
        <EmptyState
          title={missing ? 'It may have been removed' : message.title}
          description={missing ? 'This link may be out of date, or the call belongs to another company.' : message.detail}
          action={
            <Button variant="secondary" onClick={onClose}>
              Back to Calls
            </Button>
          }
        />
      </SheetShell>
    );
  }
  if (!call.data) {
    return (
      <SheetShell title="Opening this call" onClose={onClose}>
        <SkeletonRows rows={4} />
      </SheetShell>
    );
  }
  const d = call.data;
  const at = neighbors.indexOf(callId);
  const prev = at > 0 ? neighbors[at - 1] : undefined;
  const next = at >= 0 ? neighbors[at + 1] : undefined;
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle>{whoText(d, can('contacts.read'))}</SheetTitle>
          <SheetDescription>
            {[formatWhen(d.startedAt, new Date(), INDIA_TIME), d.direction === 'in' ? 'Incoming' : 'Outgoing', d.practice ? 'Practice call' : null].filter(Boolean).join(' · ')}
          </SheetDescription>
          {at >= 0 ? (
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" disabled={!prev} onClick={() => prev && onOpenCall(prev)} aria-label="Previous call">
                <ChevronLeft aria-hidden strokeWidth={1.5} />
              </Button>
              <Button variant="secondary" size="sm" disabled={!next} onClick={() => next && onOpenCall(next)} aria-label="Next call">
                <ChevronRight aria-hidden strokeWidth={1.5} />
              </Button>
            </div>
          ) : null}
        </SheetHeader>
        <SheetBody>
          <Loaded d={d} can={can} />
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

function Loaded({ d, can }: { d: CallDetail; can: (p: string) => boolean }) {
  const player = useRef<RecordingPlayerHandle>(null);
  const [noRecording, setNoRecording] = useState(false);
  const canTranscript = can('calls.read_transcript') && d.hasTranscript;
  const canRecording = can('calls.read_recording') && !d.live && d.connectedSeconds > 0 && !noRecording;
  const transcript = useQuery({ queryKey: [...callsKey, 'transcript', d.id], queryFn: () => getTranscript(d.id), enabled: canTranscript, retry: false });
  const turns = toTranscriptTurns(transcript.data?.turns, d.who?.name);
  const answers: Answer[] = Object.entries(d.answers).map(([key, value]) => ({
    question: fieldName(key),
    answer: savedText(value),
  }));
  const bookings = bookingLines(d);
  const person = d.who && (d.who.kind === 'contact' ? `/contacts/${d.who.id}` : `/people/${toPublicId(d.who.id)}`);
  const recording = canRecording ? <RecordingPlayer ref={player} src={recordingUrl(d.id)} onMissing={() => setNoRecording(true)} label="Call recording" /> : null;

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={d.live ? 'info' : d.result?.group ? GROUP_TONE[d.result.group] : 'neutral'} icon={d.live ? 'live' : undefined}>
          {resultText(d) || 'No result'}
        </StatusBadge>
        {flagText(d) ? <StatusBadge tone="info">{flagText(d)}</StatusBadge> : null}
        {d.result?.flag === 'callback_wanted' && d.who?.kind === 'contact' && can('contacts.read') ? (
          <Button asChild size="sm" variant="secondary">
            <Link href={`/contacts/${d.who.id}`}>Call them again</Link>
          </Button>
        ) : null}
        {d.systemResult && d.result && d.systemResult.code !== d.result.code && d.systemResult.group !== 'answered' ? <span className="text-meta text-text-3">{d.systemResult.label}</span> : null}
      </div>
      {d.live && (can('calls.initiate') || can('agents.test')) ? <EndCall d={d} /> : null}
      {d.reasonLabel && d.result?.group !== 'answered' && d.reasonLabel !== resultText(d) ? <p className="m-0 text-body text-text-2">{d.reasonLabel}</p> : null}

      <dl className="m-0 grid gap-2 text-body">
        <Row label="Person" value={d.who ? (person ? <Link href={person} className="underline underline-offset-4">{d.who.name}</Link> : d.who.name) : d.practice ? null : can('contacts.read') ? 'Not known' : 'Not shown to you'} />
        <Row label="Number" value={numberText(d.who?.phone ?? null, formatPhone)} />
        <Row label="Assistant" value={`${d.assistant.name}${d.assistant.version ? `, version ${d.assistant.version}` : ''}`} />
        {d.job ? <Row label="Job" value={d.job.title} /> : null}
      </dl>

      {d.summary ? (
        <section aria-labelledby="summary-h" className="grid gap-1">
          <h3 id="summary-h" className="m-0 text-label font-medium text-text">
            Summary
          </h3>
          <p className="m-0 text-body text-text-2">{d.summary}</p>
        </section>
      ) : null}

      {answers.length > 0 ? (
        <section aria-labelledby="answers-h" className="grid gap-2">
          <h3 id="answers-h" className="m-0 text-label font-medium text-text">
            What was saved
          </h3>
          <AnswersList items={answers} />
        </section>
      ) : null}

      {d.notConfirmed?.length ? (
        <Alert kind="warning" title="Needs you">
          {notConfirmedText(d.notConfirmed)}
        </Alert>
      ) : null}

      {bookings.length > 0 ? (
        <section aria-labelledby="bookings-h" className="grid gap-2">
          <h3 id="bookings-h" className="m-0 text-label font-medium text-text">
            Bookings
          </h3>
          <ul className="m-0 grid list-none gap-1 p-0">
            {bookings.map((b, i) => (
              <li key={i} className="text-body text-text">
                {b.text}
                {b.note ? <span className="block text-meta text-text-3">{b.note}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {d.sources?.length ? (
        <section aria-labelledby="sources-h" className="grid gap-2">
          <h3 id="sources-h" className="m-0 text-label font-medium text-text">
            Answered from
          </h3>
          <ul className="m-0 grid list-none gap-1 p-0">
            {[...new Map(d.sources.map((s) => [`${s.documentId}:${s.page}`, s])).values()].map((s) => (
              <li key={`${s.documentId}:${s.page}`} className="text-body text-text-2">
                {sourceText(s)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {d.actions.length > 0 ? (
        <section aria-labelledby="actions-h" className="grid gap-2">
          <h3 id="actions-h" className="m-0 text-label font-medium text-text">
            What the assistant did
          </h3>
          <ul className="m-0 grid list-none gap-2 p-0">
            {d.actions.map((a, i) => {
              const k = outcomeKey(a);
              return (
                <li key={i} className="grid gap-0.5 rounded-input border border-border px-3 py-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-body font-medium text-text">{actionName(a.name)}</span>
                    {k ? <StatusBadge tone={OUTCOME_TONE[k]}>{actionText(a)}</StatusBadge> : <span className="text-meta text-text-3">{actionText(a)}</span>}
                  </div>
                  <p className="m-0 text-meta text-text-3">
                    {formatWhen(a.at, new Date(), INDIA_TIME)}
                  </p>
                  {a.reason || (k === 'failed' && a.name.startsWith('calendar_')) ? (
                    <p className="m-0 text-body text-text-2">{a.reason ?? 'Your calendar did not answer. Check it in Settings, then Connections.'}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="cost-h" className="grid gap-2">
        <h3 id="cost-h" className="m-0 text-label font-medium text-text">
          {d.minutesCharged === null ? 'Length' : 'Length and cost'}
        </h3>
        <dl className="m-0 grid gap-2 text-body">
          <Row label="Connected" value={d.live ? 'On the call now' : formatDuration(d.connectedSeconds) || '0:00'} />
          {d.minutesCharged !== null ? <Row label="Minutes used" value={d.live ? 'Counted when the call ends' : minutesText(d.minutesCharged)} /> : null}
          {d.rupees !== null && !d.live ? <Row label="Cost" value={rupeesText(d.rupees)} /> : null}
        </dl>
        {d.minutesCharged === null ? null : d.free ? <p className="m-0 text-meta text-text-3">{freeNote(d.free)}</p> : d.rupees === null && d.minutesCharged > 0 && !d.live ? <p className="m-0 text-meta text-text-3">Taken from your free minutes.</p> : null}
        {d.premium && d.minutesCharged ? <p className="m-0 text-meta text-text-3">This voice costs a bit more: a 2-minute call is charged as 3 minutes.</p> : null}
      </section>

      {canTranscript ? (
        transcript.isError ? (
          <Alert kind="error" title={toUserMessage(transcript.error, 'load what was said').title} />
        ) : turns.length > 0 ? (
          <TranscriptCard
            title="What was said"
            subtitle={recording ? 'What was said and the recording' : undefined}
            agentState="done"
            turns={turns}
            contactLabel={whoText(d, can('contacts.read'))}
            agentLabel={d.assistant.name}
            onPlayFrom={recording ? (at) => player.current?.seek(at) : undefined}
            label={`What was said on the call with ${whoText(d, can('contacts.read'))}`}
            footer={recording}
            className="h-[30rem]"
          />
        ) : transcript.isPending ? (
          <SkeletonRows rows={3} />
        ) : null
      ) : recording ? (
        <section aria-labelledby="rec-h" className="grid gap-2">
          <h3 id="rec-h" className="m-0 text-label font-medium text-text">
            Recording
          </h3>
          {recording}
        </section>
      ) : null}

      <FollowUp d={d} />
    </div>
  );
}

/** Hang up a call that is on the line now; asks first, like the hiring page's live calls. */
function EndCall({ d }: { d: CallDetail }) {
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const end = useMutation({
    mutationFn: () => endVoiceSession(d.assistant.id, d.id),
    onSuccess: () => {
      setAsking(false);
      void queryClient.invalidateQueries({ queryKey: callsKey });
    },
  });
  return (
    <div>
      <Button variant="destructive-secondary" size="sm" onClick={() => setAsking(true)}>
        <PhoneOff aria-hidden strokeWidth={1.5} />
        End call
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={(open) => !open && !end.isPending && setAsking(false)}
        tone="danger"
        title={`End the call with ${whoText(d)}?`}
        body={`${d.assistant.name} hangs up right away.`}
        confirmLabel="End call"
        cancelLabel="Keep the call"
        busy={end.isPending}
        error={end.isError ? toUserMessage(end.error, 'end the call').detail : null}
        onConfirm={() => end.mutate()}
      />
    </div>
  );
}

const FREE: Record<string, string> = {
  short: 'Ten seconds or less is free.',
  free_practice: 'Covered by your free practice minutes.',
  voicemail: 'A call that reaches voicemail is free.',
  not_connected: 'A call that didn’t connect is free.',
};
const freeNote = (code: string) => FREE[code] ?? 'No minutes were charged for this call.';

function Row({ label, value }: { label: string; value: ReactNode }) {
  if (!value) return null;
  return (
    <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-2">
      <dt className="text-meta text-text-3">{label}</dt>
      <dd className="m-0 [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}
