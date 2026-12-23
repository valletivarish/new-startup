'use client';

import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ClipboardList } from 'lucide-react';
import { AnswersList } from '@/components/shared/answers-list';
import { Transcript, toTranscriptTurns } from '@/components/shared/transcript';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Alert } from '@/components/ui/notice';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { SkeletonRows } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { ListCell, ListRow, ListRowPrimary, ListRows } from '@/components/ui/strip';
import { toUserMessage } from '@/lib/errors';
import { formatDuration, formatWhen, INDIA_TIME } from '@/lib/format';
import { actionName, actionText, flagText, savedText, whoText } from '../calls/labels';
import { getCall, getCallTranscript, listCalls, type AssistantConfig, type AssistantDetail, type CallLine } from './assistants-api';

/** Results: this assistant's calls, with what each one saved. Practice calls are hidden unless asked for. */
export function ResultsView({ a, can }: { a: AssistantDetail; can: (permission: string) => boolean }) {
  const [practice, setPractice] = useState(false);
  const [open, setOpen] = useState<CallLine | null>(null);
  const canRead = can('calls.read');
  const calls = useInfiniteQuery({
    queryKey: ['assistant-calls', a.id, 'results', practice],
    queryFn: ({ pageParam }) => listCalls(a.id, { practice, cursor: pageParam, limit: 25 }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: canRead,
  });
  const items = calls.data?.pages.flatMap((p) => p.items) ?? [];
  const config = (a.published ?? a.draft)?.configuration;

  if (!canRead) return <p className="m-0 text-text-2">You don’t have access to calls in this company.</p>;
  return (
    <div className="grid gap-4">
      <Checkbox label="Include practice calls" checked={practice} onChange={(e) => setPractice(e.target.checked)} />
      {calls.isError ? (
        <ErrorState title={toUserMessage(calls.error, 'load the results').title} cause={toUserMessage(calls.error, 'load the results').detail} onRetry={() => void calls.refetch()} retrying={calls.isFetching} />
      ) : !calls.data ? (
        <SkeletonRows rows={4} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<ClipboardList />}
          title="No calls yet"
          description={practice ? 'Hear a practice call and it shows here.' : 'Calls show here with what each one saved. Practice calls are hidden until you tick “Include practice calls”.'}
          className="rounded-card border border-border"
        />
      ) : (
        <>
          <ListRows aria-label="Calls" columns="minmax(0,2fr) minmax(0,1.3fr) minmax(0,1fr) auto" header={<><span>Person</span><span>Result</span><span>Length</span><span>When</span></>}>
            {items.map((c) => (
              <ListRow key={c.id}>
                <ListRowPrimary
                  title={whoText(c)}
                  meta={c.who?.phone ?? undefined}
                  tag={c.practice ? 'Practice' : undefined}
                  onOpen={() => setOpen(c)}
                />
                <ListCell className="text-text">{c.live ? 'On the call now' : (c.result?.label ?? 'No result')}{flagText(c) ? ` · ${flagText(c)}` : ''}</ListCell>
                <ListCell className="max-md:hidden">{formatDuration(c.connectedSeconds)}</ListCell>
                <ListCell>{formatWhen(c.startedAt, new Date(), INDIA_TIME)}</ListCell>
              </ListRow>
            ))}
          </ListRows>
          {calls.hasNextPage ? (
            <div>
              <Button variant="secondary" loading={calls.isFetchingNextPage} onClick={() => void calls.fetchNextPage()}>
                Show more
              </Button>
            </div>
          ) : null}
        </>
      )}
      <Sheet open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent>{open ? <CallSheet line={open} name={a.name} config={config} can={can} /> : null}</SheetContent>
      </Sheet>
    </div>
  );
}

function CallSheet({ line, name, config, can }: { line: CallLine; name: string; config: AssistantConfig | undefined; can: (p: string) => boolean }) {
  const call = useQuery({ queryKey: ['call', line.id], queryFn: () => getCall(line.id) });
  const transcript = useQuery({
    queryKey: ['call', line.id, 'transcript'],
    queryFn: () => getCallTranscript(line.id),
    enabled: can('calls.read_transcript') && call.data?.hasTranscript === true,
  });
  const c = call.data;
  const answers = c && config ? config.fields.map((f) => ({ question: f.label || f.key, answer: savedText(c.answers[f.key]) })) : [];
  const turns = toTranscriptTurns(transcript.data?.turns, whoText(line));
  return (
    <>
      <SheetHeader>
        <SheetTitle>{whoText(line)}</SheetTitle>
        <SheetDescription>
          {formatWhen(line.startedAt, new Date(), INDIA_TIME)} · {formatDuration(line.connectedSeconds)}
        </SheetDescription>
      </SheetHeader>
      <SheetBody>
        {call.isError ? (
          <Alert kind="error">{toUserMessage(call.error, 'load this call').detail}</Alert>
        ) : !c ? (
          <SkeletonRows rows={3} />
        ) : (
          <div className="grid gap-5">
            <div className="flex flex-wrap gap-2">
              {c.practice ? <StatusBadge tone="info">Practice</StatusBadge> : null}
              <StatusBadge tone="neutral">{c.result?.label ?? 'No result'}</StatusBadge>
              {flagText(c) ? <StatusBadge tone="info">{flagText(c)}</StatusBadge> : null}
              {c.assistant.version ? <StatusBadge tone="neutral">Version {c.assistant.version}</StatusBadge> : null}
            </div>
            {c.summary ? (
              <section aria-label="Summary" className="rounded-card-sm bg-subtle p-4">
                <h3 className="m-0 text-label font-semibold text-text">Summary</h3>
                <p className="mb-0 mt-1.5 text-body leading-relaxed text-text [overflow-wrap:anywhere]">{c.summary}</p>
              </section>
            ) : null}
            {answers.length > 0 ? (
              <section aria-label="Saved answers" className="grid gap-3">
                <h3 className="m-0 text-label font-semibold text-text">Saved answers</h3>
                <AnswersList items={answers} />
              </section>
            ) : null}
            {c.actions.length > 0 ? (
              <section aria-label="What it did" className="grid gap-2">
                <h3 className="m-0 text-label font-semibold text-text">What it did</h3>
                <ul role="list" className="m-0 list-none p-0 text-body text-text-2">
                  {c.actions.map((x, i) => (
                    <li key={i}>
                      {actionName(x.name)} · {actionText(x)}{x.reason ? `. ${x.reason}` : ''}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {turns.length > 0 ? (
              <section aria-label="What was said" className="grid gap-3">
                <h3 className="m-0 text-label font-semibold text-text">What was said</h3>
                <Transcript turns={turns} label="What was said on the call" agentLabel={name} />
              </section>
            ) : null}
          </div>
        )}
      </SheetBody>
    </>
  );
}
