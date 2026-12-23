'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RotateCcw } from 'lucide-react';
import { sayOf } from '@/components/assistants/assistants-api';
import { CARD, CardTitle, Figure } from '@/components/analytics/call-numbers';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Alert } from '@/components/ui/notice';
import { campaignKey, isStale, peopleReasons, retry, type Campaign } from './api';
import { useReportStale } from './campaign-page';
import { called, FAILURES, minutesUsedWords, minutesWord, peopleWord, SIX, staleName, timeLeft, toCall, when } from './words';

/**
 * Progress: the six counts (they add up to the people), how far along it is, minutes, the next call or why it waits, and what
 * went wrong by reason, with a button to try the missed calls again for a finished campaign. The page above asks again every 4 seconds while it runs.
 */
export function ProgressView({ c, can }: { c: Campaign; can: (permission: string) => boolean }) {
  const n = c.counts;
  const left = timeLeft(c);
  return (
    <div className="grid gap-6">
      <section aria-labelledby="progress-title" className={CARD}>
        <CardTitle id="progress-title" title={c.state === 'cancelled' ? 'Cancelled' : `${c.percentDone}% done`}>
          {c.state === 'draft'
            ? 'Nobody is called until you start it.'
            : c.state === 'cancelled'
              ? `${peopleWord(called(n))} called before it was cancelled. The others were not called.`
              : `${called(n).toLocaleString('en-IN')} of ${toCall(n).toLocaleString('en-IN')} people called${n.skipped ? `, ${n.skipped.toLocaleString('en-IN')} left out` : ''}.`}
        </CardTitle>
        {c.state === 'cancelled' ? null : (
          <div role="progressbar" aria-label="Percent done" aria-valuemin={0} aria-valuemax={100} aria-valuenow={c.percentDone} className="h-2 overflow-hidden rounded-pill bg-muted">
            <div className="h-full rounded-pill bg-accent transition-[width] duration-slow" style={{ width: `${c.percentDone}%` }} />
          </div>
        )}
        <dl className="m-0 mt-6 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3">
          <Figure label="Spoke to" value={n.done.toLocaleString('en-IN')} note="Finished, no more calls needed" />
          <Figure label="Not reached" value={n.noConnect.toLocaleString('en-IN')} note="Did not pick up, busy, or the call failed" />
          <Figure label="Still to call" value={(n.waiting + n.calling + n.retry).toLocaleString('en-IN')} note="Waiting, on a call now, or to try again" />
        </dl>
        <details className="mt-5 text-meta text-text-2">
          <summary className="w-fit cursor-pointer font-medium text-text">The full count</summary>
          <dl className="m-0 mt-4 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 lg:grid-cols-6">
            {SIX.map((s) => (
              <Figure key={s.key} label={s.label} value={n[s.key].toLocaleString('en-IN')} note={s.help} />
            ))}
          </dl>
          <p className="mb-0 mt-4 text-text-3">{`${peopleWord(n.people)} in all. The six counts add up to this.`}</p>
        </details>
      </section>

      <section aria-labelledby="facts-title" className={CARD}>
        <CardTitle id="facts-title" title="Where it stands" />
        <dl className="m-0 grid gap-x-6 gap-y-5 sm:grid-cols-3">
          {c.minutesUsed !== null ? (
            <Fact
              label={minutesUsedWords(c).label}
              value={minutesWord(c.minutesUsed)}
              note={[minutesUsedWords(c).note, c.budgetMinutes !== null ? `Budget ${minutesWord(c.budgetMinutes)}. Calls already on the line can go a little over.` : null].filter(Boolean).join(' ') || undefined}
            />
          ) : c.budgetMinutes !== null ? (
            <Fact label="Minutes budget" value={minutesWord(c.budgetMinutes)} />
          ) : null}
          {c.state === 'running' || c.state === 'scheduled' ? (
            <Fact label="Next call" value={c.waitingText ?? (c.state === 'scheduled' ? (c.startsAt ? `Starts ${when(c.startsAt)}, India time.` : 'At its start time.') : 'Calls are going out.')} />
          ) : c.state === 'paused' ? (
            <Fact
              label="Why it waits"
              value={c.pauseReason === 'out_of_minutes' && c.practice ? 'Your free practice minutes are used. Add minutes, then choose Resume.' : whyPaused(c.pauseText)}
              action={c.pauseReason === 'out_of_minutes' ? <Link href="/settings/billing" className="text-meta font-medium">Add minutes</Link> : undefined}
            />
          ) : null}
          {left ? <Fact label="Time left" value={left} note={c.minutesLeftEstimate === null ? 'It needs 10 finished calls to say.' : undefined} /> : null}
        </dl>
        {c.limitedByWorkspace !== null ? (
          <p className="mb-0 mt-5 text-meta text-text-2">{`Your company’s limit is ${c.limitedByWorkspace} ${c.limitedByWorkspace === 1 ? 'call' : 'calls'} at the same time, so it phones no more than that.`}</p>
        ) : null}
      </section>

      <WentWrong c={c} can={can} />
    </div>
  );
}

/** The badge already says Paused: start the reason with what it is. */
const whyPaused = (text: string | null): string => {
  const t = (text ?? 'You paused it.').replace(/^Paused:\s*/i, '');
  return t.charAt(0).toUpperCase() + t.slice(1);
};

function Fact({ label, value, note, action }: { label: string; value: string; note?: string; action?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta text-text-3">{label}</dt>
      <dd className="m-0 mt-1 text-md font-semibold text-text">{value}</dd>
      {note ? <dd className="m-0 mt-0.5 text-caption text-text-3">{note}</dd> : null}
      {action ? <dd className="m-0 mt-1">{action}</dd> : null}
    </div>
  );
}

/** What did not connect or was left out after Start, by reason. Each reason's count is the server's own total for it. */
function WentWrong({ c, can }: { c: Campaign; can: (permission: string) => boolean }) {
  const queryClient = useQueryClient();
  const reportStale = useReportStale();
  const [ticked, setTicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = c.counts;
  const answer = useQuery({
    // The counts are in the key, so a new failure or skip asks again and nothing else does.
    queryKey: [...campaignKey(c.id), 'reasons', n.noConnect, n.skipped],
    queryFn: () => peopleReasons(c.id),
    enabled: n.noConnect + n.skipped > 0,
    staleTime: Infinity,
    placeholderData: (previous) => previous,
  });
  const rows = FAILURES.flatMap((f) => {
    const total = answer.data?.items.find((x) => x.state === f.state && x.reason === f.code)?.count;
    return total ? [{ ...f, total }] : [];
  });
  const loading = answer.isLoading;
  const failed = answer.isError;
  const mayRetry = c.actions.includes('retry') && can('campaigns.run');
  const card = useRef<HTMLElement>(null);
  // "Try again" in the header opens this page at #try-again, before these counts have loaded: go there once they have.
  const arrived = rows.length > 0 || !loading;
  useEffect(() => {
    if (arrived && window.location.hash === '#try-again') card.current?.scrollIntoView({ block: 'start' });
  }, [arrived]);
  const pick = rows.filter((r) => ticked.includes(r.code)).reduce((s, r) => s + r.total, 0);

  async function again() {
    setBusy(true);
    setError(null);
    try {
      const r = await retry(c.id, c.revision, ticked);
      queryClient.setQueryData(campaignKey(c.id), r.campaign);
      void queryClient.invalidateQueries({ queryKey: campaignKey(c.id) });
      setTicked([]);
      toast.success(r.already ? 'That was already done.' : `${peopleWord(r.people)} will be tried again.`);
    } catch (e) {
      if (isStale(e)) reportStale(staleName(e.serverMessage));
      else setError(sayOf(e, 'try again'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section ref={card} id="try-again" aria-labelledby="wrong-title" className={`${CARD} scroll-mt-6`}>
      <CardTitle id="wrong-title" title="What went wrong">
        {mayRetry && rows.some((r) => r.retry) ? 'Tick the reasons to try again. Each person gets one more try.' : 'People who weren’t reached or weren’t called, by reason.'}
      </CardTitle>
      {rows.length === 0 ? (
        <p className="m-0 text-text-2">{loading ? 'Counting…' : failed ? 'We couldn’t count these. Reload the page.' : c.state === 'draft' ? 'Nothing yet.' : 'Nothing has gone wrong so far.'}</p>
      ) : (
        <ul role="list" className="m-0 grid list-none gap-1 p-0">
          {rows.map((r) => (
            <li key={r.code} className="flex min-h-11 items-center justify-between gap-3 border-b border-border last:border-b-0">
              {mayRetry && r.retry ? (
                <Checkbox
                  checked={ticked.includes(r.code)}
                  onChange={(e) => setTicked((t) => (e.target.checked ? [...t, r.code] : t.filter((x) => x !== r.code)))}
                  label={r.label}
                />
              ) : (
                <span className="text-body text-text">{r.label}</span>
              )}
              <span className="shrink-0 text-body tabular-nums text-text-2">{peopleWord(r.total)}</span>
            </li>
          ))}
        </ul>
      )}
      {mayRetry && rows.some((r) => r.retry) ? (
        <div className="mt-5 grid justify-items-start gap-3">
          {error ? <Alert kind="error">{error}</Alert> : null}
          <Button type="button" loading={busy} disabled={pick === 0} onClick={() => void again()}>
            <RotateCcw aria-hidden strokeWidth={1.5} />
            {pick === 0 ? 'Try again' : `Try ${peopleWord(pick)} again`}
          </Button>
          <p className="m-0 text-meta text-text-3">{pick === 0 ? 'The button is grey until you tick a reason. ' : ''}Numbers that can’t be called and people who asked not to be called can’t be tried again.</p>
        </div>
      ) : null}
    </section>
  );
}
