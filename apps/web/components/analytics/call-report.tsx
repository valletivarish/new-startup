'use client';

/**
 * Reports for every call: the numbers of a period, from the database, for any assistant or campaign. The filter lives in the
 * address, so a reload or a shared link keeps it. The number of calls opens Calls with the same filter and is the same number
 * there. "Download report" gives the same numbers as a file.
 */

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { LoadError } from '@/components/shared/load-error';
import { PrepareDownload } from '@/components/shared/prepare-download';
import { listAssistantNames } from '@/components/calls/api';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { Input, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Segmented } from '@/components/ui/segmented';
import { Skeleton, SkeletonGroup, useHeldLoading } from '@/components/ui/skeleton';
import { useTelephony } from '@/features/telephony/use-telephony';
import { listCampaigns } from '@/components/campaigns/api';
import { CARD, CostFigures, DaysCard, Figure, Figures, GoalFigure, LengthCard, NoCalls, ResultsCard } from './call-numbers';
import { AssistantTable } from './assistant-table';
import { callsCsvUrl, getCallReport, reportsKey } from './reports-api';
import { callsLink, countText, filterOfView, PERIODS, percentText, periodRange, rangeLabel, searchOfView, viewFromSearch, ZONES, type PeriodKey, type ReportView } from './report-words';

const FIELD = 'grid gap-1 text-meta text-text-3';
const HEIGHT = 'h-10 [@media(pointer:coarse)]:h-11';

/** A date typed by hand passes through half-finished values (year 0002, or empty): keep them in the box and send only a whole date. */
function DayInput({ value, onCommit }: { value: string | undefined; onCommit: (day: string | undefined) => void }) {
  const [text, setText] = useState(value ?? '');
  useEffect(() => setText(value ?? ''), [value]);
  return (
    <Input
      type="date"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        if (e.target.value >= '2000-01-01') onCommit(e.target.value);
      }}
      onBlur={() => !text && onCommit(undefined)}
      className={`${HEIGHT} sm:w-44`}
    />
  );
}

export function CallReport({ can }: { can: (permission: string) => boolean }) {
  const telephony = useTelephony();
  const realCallsOff = Boolean(telephony.data && !telephony.data.openOutbound);
  const router = useRouter();
  const search = useSearchParams().toString();
  const view = useMemo(() => viewFromSearch(search), [search]);
  // A company whose only calls are practice calls would see an empty page: its practice calls are shown, as on Calls.
  const [withPractice, setWithPractice] = useState(false);
  const real = useMemo(() => filterOfView(view), [view]);
  const filter = useMemo(() => (withPractice ? { ...real, practice: '1' } : real), [real, withPractice]);
  const set = (patch: Partial<ReportView>) => {
    const next = searchOfView({ ...view, ...patch });
    router.replace(next ? `/reports?${next}` : '/reports', { scroll: false });
  };
  const setPeriod = (period: PeriodKey) =>
    set(period === 'custom' ? { period, ...periodRange(view.period, view.tz, view) } : { period, from: undefined, to: undefined });

  const problem = view.period === 'custom' && view.from && view.to && view.to < view.from ? 'The “To” date is before the “From” date. Change one of them.' : '';
  const numbers = useQuery({
    queryKey: [...reportsKey, 'calls', filter],
    queryFn: () => getCallReport(filter),
    enabled: !problem,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  });
  const practiceOnly = useQuery({
    queryKey: [...reportsKey, 'calls', { ...real, practice: '1' }],
    queryFn: () => getCallReport({ ...real, practice: '1' }),
    enabled: !problem && !withPractice && numbers.data?.calls === 0 && !numbers.isPlaceholderData,
  });
  useEffect(() => {
    if (practiceOnly.data && practiceOnly.data.calls > 0) setWithPractice(true);
  }, [practiceOnly.data]);
  const assistants = useQuery({ queryKey: ['calls', 'assistants'], queryFn: listAssistantNames });
  const campaigns = useQuery({ queryKey: ['reports', 'campaigns'], queryFn: () => listCampaigns({ limit: 100 }), enabled: can('campaigns.read') });
  const loading = useHeldLoading(numbers.isPending && numbers.fetchStatus !== 'idle');
  const data = numbers.data;
  const zones = ZONES.some((z) => z.value === view.tz) ? ZONES : [...ZONES, { value: view.tz, label: view.tz }];
  const narrowed = Boolean(view.assistantId || view.campaignId);
  const range = rangeLabel(filter.from, filter.to);
  const callsHref = callsLink(filter);

  return (
    <>
      <PageHeader
        title="Reports"
        accent="on your calls"
        description="How many calls were made and how they ended."
        actions={<PrepareDownload request={{ href: callsCsvUrl(filter), fileName: 'calls-report.csv' }} label="Download report" disabled={!data || Boolean(problem)} />}
      />

      <div className="grid gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <Segmented<PeriodKey> label="Period" value={view.period} onValueChange={setPeriod} options={PERIODS} collapseBelow="md" />
          {view.period === 'custom' ? (
            <>
              <label className={FIELD}>
                From
                <DayInput value={view.from} onCommit={(from) => set({ from })} />
              </label>
              <label className={FIELD}>
                To
                <DayInput value={view.to} onCommit={(to) => set({ to })} />
              </label>
            </>
          ) : null}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:flex sm:flex-wrap">
          <label className={FIELD}>
            Assistant
            <Select value={view.assistantId ?? ''} onChange={(e) => set({ assistantId: e.target.value || undefined })} className="sm:w-56">
              <option value="">All assistants</option>
              {(assistants.data?.agents ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </label>
          {can('campaigns.read') ? (
            <label className={FIELD}>
              Campaign
              <Select value={view.campaignId ?? ''} onChange={(e) => set({ campaignId: e.target.value || undefined })} className="sm:w-56">
                <option value="">All campaigns</option>
                {(campaigns.data?.items ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </label>
          ) : null}
          <label className={FIELD}>
            Time zone
            <Select value={view.tz} onChange={(e) => set({ tz: e.target.value })} className="sm:w-56">
              {zones.map((z) => (
                <option key={z.value} value={z.value}>
                  {z.label}
                </option>
              ))}
            </Select>
          </label>
        </div>
      </div>

      {problem ? (
        <Alert kind="warning" title={problem} />
      ) : numbers.isError && !data ? (
        <LoadError error={numbers.error} context="load your reports" onRetry={() => void numbers.refetch()} retrying={numbers.isFetching} />
      ) : !data || loading ? (
        numbers.fetchStatus === 'paused' ? <ErrorState variant="offline" onRetry={() => void numbers.refetch()} /> : <ReportSkeleton />
      ) : (
        <div className="grid gap-6" aria-busy={numbers.isPlaceholderData}>
          {numbers.isRefetchError ? (
            <Alert
              kind="warning"
              title="Couldn’t refresh Reports"
              action={
                <Button variant="secondary" size="sm" loading={numbers.isFetching} onClick={() => void numbers.refetch()}>
                  Retry
                </Button>
              }
            >
              These numbers are from the last time it loaded.
            </Alert>
          ) : null}
          {data.calls === 0 ? (
            <NoCalls
              title={`No calls ${range === 'all time' ? 'yet' : `in ${range}`}`}
              description={narrowed ? 'Choose a longer period or show every assistant and campaign.' : realCallsOff ? 'Real phone calls are not switched on for you yet. A practice call shows here once you make one.' : 'Calls HRVoice makes or takes show up here.'}
              action={
                narrowed ? (
                  <Button variant="secondary" onClick={() => set({ assistantId: undefined, campaignId: undefined })}>
                    Show every assistant and campaign
                  </Button>
                ) : (
                  <>
                    <Button asChild>
                      <Link href="/assistants">Make a practice call</Link>
                    </Button>
                    {can('campaigns.read') ? (
                      <Button asChild variant="secondary">
                        <Link href="/campaigns">Create a campaign</Link>
                      </Button>
                    ) : null}
                  </>
                )
              }
            />
          ) : (
            <>
              <section aria-labelledby="rep-calls" className={CARD}>
                <h2 id="rep-calls" className="m-0 text-title font-semibold text-text">
                  {withPractice ? 'Practice calls' : 'Calls'}, {range}
                </h2>
                {withPractice ? <p className="m-0 mt-1 text-text-2">You have no real calls in this period, so these are your practice calls.</p> : null}
                <div className="mt-3 flex flex-col gap-6">
                  <p className="m-0 flex items-baseline gap-2.5">
                    <Link
                      href={callsHref}
                      aria-label={`${countText(data.calls, 'call', 'calls')}. Open them on Calls.`}
                      className="text-[3.5rem] font-semibold leading-none tracking-[-0.045em] tabular-nums text-text underline decoration-border-input underline-offset-8 hover:decoration-current"
                    >
                      {data.calls.toLocaleString('en-IN')}
                    </Link>
                    <span className="text-section font-medium text-text-2">{data.calls === 1 ? 'call' : 'calls'}</span>
                  </p>
                  <Figures>
                    <Figure label="Calls made" value={data.dialled} note="Calls your assistants made" />
                    <Figure label="Picked up" value={data.answered} note={`${percentText(data.answerRate)} of calls made`} />
                    {data.incoming > 0 ? <Figure label="Incoming" value={data.incoming} note="Not in the answer rate" /> : null}
                    <Figure label="Talked to the end" value={data.completed} note={`${percentText(data.completionRate)} of calls picked up. Includes incoming calls.`} />
                    <GoalFigure goal={data.goal} />
                    <CostFigures minutes={data.minutesCharged} rupees={data.rupees} />
                  </Figures>
                </div>
              </section>
              <details className="grid gap-6 text-meta text-text-2">
                <summary className="w-fit cursor-pointer font-medium text-text">More detail</summary>
                <div className="mt-6 grid gap-6">
                  <Figures className="px-1">
                    <Figure label="Rang out" value={data.noAnswer} note="Calls you made that nobody answered" />
                    <Figure label="Busy" value={data.busy} />
                    <Figure label="Voicemail" value={data.voicemail} />
                    <Figure label="Failed" value={data.failed} />
                  </Figures>
                  <div className="grid gap-6 xl:grid-cols-2">
                    <ResultsCard numbers={data} />
                    <LengthCard numbers={data} />
                  </div>
                  <DaysCard numbers={data} from={filter.from} to={filter.to} />
                </div>
              </details>
            </>
          )}
          {data.calls === 0 ? null : <AssistantTable filter={filter} />}
        </div>
      )}
    </>
  );
}

function ReportSkeleton() {
  return (
    <SkeletonGroup>
      <div className="space-y-6">
        <div className={CARD}>
          <Skeleton className="h-4 w-36 rounded-pill" />
          <Skeleton className="mt-5 h-14 w-32" />
          <div className="mt-6 grid grid-cols-2 gap-5 sm:grid-cols-4">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        </div>
        <div className="grid gap-6 xl:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className={`${CARD} space-y-4`}>
              <Skeleton className="h-4 w-40 rounded-pill" />
              {[0, 1, 2].map((row) => (
                <Skeleton key={row} className="h-3 w-full rounded-pill" />
              ))}
            </div>
          ))}
        </div>
      </div>
    </SkeletonGroup>
  );
}
