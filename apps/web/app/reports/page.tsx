'use client';

/**
 * Analytics: what HRVoice's phone calls added up to this month or last, and where candidates are now.
 * One server summary per month, counted in the database, so a busy company shows every call.
 * A number that didn't load is shown as missing, never as 0.
 */

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState, type ReactNode } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { ChartColumn, CircleCheck, Lock, PhoneMissed, Plus } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { CallReport } from '@/components/analytics/call-report';
import { DayChart, ShareBars, StageBars } from '@/components/analytics/charts';
import { Button } from '@/components/ui/button';
import { cn } from '@/components/ui/cn';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { PageHeader, PageMain } from '@/components/ui/page-header';
import { Segmented } from '@/components/ui/segmented';
import { Skeleton, SkeletonGroup, useHeldLoading } from '@/components/ui/skeleton';
import { ListCell, ListRow, ListRowPrimary, ListRows } from '@/components/ui/strip';
import { StatusBadge } from '@/components/ui/state-tag';
import { SourceCountsBars } from '@/features/sources';
import { getHiringReport, type HiringReport, type Me } from '@/lib/api';
import { toUserMessage } from '@/lib/errors';
import { toPublicId } from '@/lib/public-id';
import { getStateMeta, JOB_STATUS_LABEL } from '@/lib/status-labels';
import { useMe } from '@/lib/use-me';
import { useOnline } from '@/lib/use-online';
import { useUseCase } from '@/lib/use-cases';
import { monthKey, toDays, toOutcomes } from '@/lib/report';
import { monthPeriod, type CallOutcomes } from '@/lib/usage';

const CARD = 'rounded-card border border-border bg-canvas p-5 sm:p-6';
/** StatusTag's words for a call that didn't connect, reason unknown. */
const GENERIC_MISS = getStateMeta('call', 'failed').label;

type ReportJob = HiringReport['jobs'][number];

export default function ReportsPage() {
  // useSearchParams needs a boundary.
  return (
    <Suspense fallback={null}>
      <ReportsBody />
    </Suspense>
  );
}

type ReportView = 'all' | 'hiring';

function ReportsBody() {
  const me = useMe();
  const view: ReportView = useSearchParams().get('view') === 'hiring' ? 'hiring' : 'all';
  return (
    <AppShell profile={me.data ?? null}>
      <PageMain>
        <AnalyticsContent me={me} view={view} />
      </PageMain>
    </AppShell>
  );
}

/** All calls, or the hiring numbers this page has always shown (at ?view=hiring). */
function ViewSwitch({ view }: { view: ReportView }) {
  const router = useRouter();
  return (
    <Segmented<ReportView>
      label="Reports"
      value={view}
      onValueChange={(next) => router.replace(next === 'hiring' ? '/reports?view=hiring' : '/reports', { scroll: false })}
      options={[
        { value: 'all', label: 'All calls' },
        { value: 'hiring', label: 'Hiring' },
      ]}
    />
  );
}

const TITLE = { title: 'Reports', accent: 'on your calls' } as const;

function AnalyticsContent({ me, view }: { me: UseQueryResult<Me>; view: ReportView }) {
  const loading = useHeldLoading(me.isPending);
  if (me.data && !loading) {
    const permissions = me.data.activeOrganization?.permissions ?? null;
    if (!permissions) {
      return (
        <>
          <PageHeader {...TITLE} />
          <EmptyState
            icon={<Lock />}
            title="Choose a company first"
            description="Reports count the calls of one company. Choose one from the account menu."
            action={
              <Button asChild variant="secondary">
                <Link href="/jobs">Go to Jobs</Link>
              </Button>
            }
          />
        </>
      );
    }
    if (!permissions.includes('analytics.read')) {
      return (
        <>
          <PageHeader {...TITLE} />
          <EmptyState
            icon={<Lock />}
            title="Reports aren’t shared with you"
            description="Ask an admin of your company to give you access."
          />
        </>
      );
    }
    return (
      <>
        <ViewSwitch view={view} />
        {view === 'hiring' ? <HiringReportView orgId={me.data.activeOrganization?.id ?? ''} permissions={permissions} /> : <CallReport can={(p) => permissions.includes(p)} />}
      </>
    );
  }
  if (me.isError) {
    return (
      <>
        <PageHeader {...TITLE} />
        <LoadError
          error={me.error}
          context="load your account"
          onRetry={() => void me.refetch()}
          retrying={me.isFetching}
        />
      </>
    );
  }
  return (
    <>
      <PageHeader {...TITLE} />
      <AnalyticsSkeleton />
    </>
  );
}

function LoadError({
  error,
  context,
  onRetry,
  retrying,
}: {
  error: unknown;
  context: string;
  onRetry: () => void;
  retrying: boolean;
}) {
  const online = useOnline();
  if (!online) return <ErrorState variant="offline" onRetry={onRetry} retrying={retrying} />;
  const message = toUserMessage(error, context);
  return <ErrorState title={message.title} cause={message.detail} onRetry={onRetry} retrying={retrying} />;
}

type PeriodKey = 'this' | 'last';

function HiringReportView({ orgId, permissions }: { orgId: string; permissions: string[] }) {
  const { labels } = useUseCase();
  const [periodKey, setPeriodKey] = useState<PeriodKey>('this');
  const [jobFilter, setJobFilter] = useState('all');
  const period = useMemo(() => monthPeriod(periodKey === 'this' ? 0 : -1), [periodKey]);
  const query = useQuery({
    queryKey: ['analytics', orgId, monthKey(period)],
    queryFn: () => getHiringReport(monthKey(period)),
  });
  const loading = useHeldLoading(query.isPending);
  const data = loading ? undefined : query.data;
  const jobs = data?.jobs ?? null;
  const job = jobFilter === 'all' ? null : (jobs?.find((j) => j.jobId === jobFilter) ?? null);
  const month = period.label.split(' ')[0] ?? period.label;

  const header = (
    <PageHeader
      {...TITLE}
      // The filters need the room: beside the title from xl, under it before that.
      className="md:flex-col md:items-start xl:flex-row xl:items-center"
      description={`Calls HRVoice made in ${period.label}${job ? ` for ${job.title}` : ''}, and where your ${labels.contact.many.toLowerCase()} are now.`}
      actions={
        data ? (
          <>
            <Segmented<PeriodKey>
              label="Month"
              value={periodKey}
              onValueChange={setPeriodKey}
              options={[
                { value: 'this', label: 'This month' },
                { value: 'last', label: 'Last month' },
              ]}
            />
            {jobs && jobs.length > 0 ? (
              <Select
                aria-label={`Show one ${labels.workItem.one.toLowerCase()}`}
                value={job ? job.jobId : 'all'}
                onChange={(event) => setJobFilter(event.target.value)}
                className="w-full sm:w-60"
              >
                <option value="all">All {labels.workItem.many.toLowerCase()}</option>
                {jobs.map((j) => (
                  <option key={j.jobId} value={j.jobId}>
                    {j.title}
                  </option>
                ))}
              </Select>
            ) : null}
          </>
        ) : (
          // Same boxes as the filters, so nothing moves when the data arrives.
          <>
            <Skeleton className="h-10 w-48 rounded-input" />
            <Skeleton className="h-11 w-full rounded-input sm:w-60" />
          </>
        )
      }
    />
  );

  if (!data) {
    if (query.isError || query.fetchStatus === 'paused') {
      return (
        <>
          <PageHeader {...TITLE} />
          {query.isError ? (
            <LoadError
              error={query.error}
              context="load your reports"
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          ) : (
            <ErrorState variant="offline" onRetry={() => void query.refetch()} />
          )}
        </>
      );
    }
    return (
      <>
        {header}
        <AnalyticsSkeleton />
      </>
    );
  }

  return (
    <>
      {header}
      {query.isRefetchError ? (
        <Alert
          kind="warning"
          title="Couldn’t refresh Reports"
          action={
            <Button variant="secondary" size="sm" loading={query.isFetching} onClick={() => void query.refetch()}>
              Retry
            </Button>
          }
        >
          These numbers are from the last time it loaded.
        </Alert>
      ) : null}
      <Report data={data} period={period} month={month} job={job} canReadPeople={permissions.includes('candidates.read')} />
    </>
  );
}

function Report({
  data,
  period,
  month,
  job,
  canReadPeople,
}: {
  data: HiringReport;
  period: ReturnType<typeof monthPeriod>;
  month: string;
  job: ReportJob | null;
  canReadPeople: boolean;
}) {
  const { labels, stages } = useUseCase();
  const contacts = labels.contact.many.toLowerCase();
  const { jobs } = data;
  const counts = job ? job.calls : data.total;
  const outcomes = toOutcomes(counts);
  const days = useMemo(() => toDays(job ? job.byDay : data.byDay, period), [job, data.byDay, period]);
  const minutes = counts.minutes;
  const showOutcomes = outcomes.total > 0;
  const showStages = jobs.length > 0;
  const stageRows = (job ? [job] : jobs).flatMap((j) => (j.stages ? [{ id: j.jobId, title: j.title, counts: j.stages }] : []));

  if (jobs.length === 0 && data.total.total === 0) {
    return (
      <EmptyState
        icon={<ChartColumn />}
        title="No calls yet"
        description={`Once HRVoice calls your ${contacts}, this page shows calls per day, how each call ended, where each ${labels.contact.one.toLowerCase()} stands and the minutes used.`}
        action={
          <Button asChild>
            <Link href="/jobs?create=1">
              <Plus aria-hidden strokeWidth={1.5} />
              Create {labels.workItem.one.toLowerCase()}
            </Link>
          </Button>
        }
        className="rounded-card border border-border"
      />
    );
  }

  return (
    <>
      <section aria-labelledby="analytics-calls" className={CARD}>
        <h2 id="analytics-calls" className="m-0 text-title font-semibold text-text">
          Calls in {month}
        </h2>
        {outcomes.total === 0 ? (
          <EmptyState
            headingLevel={3}
            agent="idle"
            title={`No calls in ${month}`}
            description="Calls HRVoice makes to your candidates show up here by day. Practice calls and the sample job aren’t counted, so this stays empty until real calls are made."
            className="py-10"
          />
        ) : (
          <>
            <div className="mt-3 flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
              <p className="m-0 flex items-baseline gap-2.5">
                {/* The page's lead number: proportional figures, the same sans, like Home's. */}
                <span className="text-[3.5rem] font-semibold leading-none tracking-[-0.045em] text-text">
                  {outcomes.total}
                </span>
                <span className="text-section font-medium text-text-2">{outcomes.total === 1 ? 'call' : 'calls'}</span>
              </p>
              <dl className="m-0 grid grid-cols-3 gap-x-6 sm:gap-x-10">
                <Figure
                  label="Connected"
                  value={outcomes.connected}
                  note={`${Math.round((outcomes.connected / outcomes.total) * 100)}% of calls`}
                />
                <Figure label="Didn’t connect" value={outcomes.notConnected} />
                <Figure label="Minutes" value={minutes} note="Time on calls" />
              </dl>
            </div>
            <div className="mt-8">
              <DayChart days={days} loadedFrom={null} />
            </div>
          </>
        )}
      </section>

      {showOutcomes || showStages ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {showOutcomes ? <Outcomes outcomes={outcomes} /> : null}
          {showStages ? (
            <section aria-labelledby="analytics-stages" className={cn(CARD, !showOutcomes && 'xl:col-span-2')}>
              <CardTitle id="analytics-stages" title={`Where ${contacts} are now`} />
              {stageRows.length > 0 ? (
                <StageBars rows={stageRows} stages={stages} emptyLabel={`No ${contacts} yet`} />
              ) : (
                <p className="m-0 text-text-2">
                  {labels.contact.many} aren’t shared with you. Ask an admin of your company to let you see them.
                </p>
              )}
            </section>
          ) : null}
        </div>
      ) : null}

      <SourceCountsBars jobId={job?.jobId} enabled={canReadPeople} />

      {jobs.length > 0 ? <ByJob jobs={job ? [job] : jobs} /> : null}
    </>
  );
}

function Figure({ label, value, note }: { label: string; value: number; note?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta text-text-3">{label}</dt>
      <dd className="m-0 mt-1 text-subpage text-text">{value}</dd>
      {note ? <dd className="m-0 mt-0.5 text-caption text-text-3">{note}</dd> : null}
    </div>
  );
}

function CardTitle({ id, title, children }: { id: string; title: string; children?: ReactNode }) {
  return (
    <div className="mb-5">
      <h2 id={id} className="m-0 text-title font-semibold text-text">
        {title}
      </h2>
      {children ? <p className="mb-0 mt-1 text-meta text-text-3">{children}</p> : null}
    </div>
  );
}

function Outcomes({ outcomes }: { outcomes: CallOutcomes }) {
  return (
    <section aria-labelledby="analytics-outcomes" className={CARD}>
      <CardTitle id="analytics-outcomes" title="How calls ended" />
      <ShareBars
        label="How calls ended"
        total={outcomes.total}
        rows={[
          {
            key: 'connected',
            label: (
              <StatusBadge tone="success" icon={CircleCheck}>
                Connected
              </StatusBadge>
            ),
            count: outcomes.connected,
          },
          {
            key: 'not-connected',
            label: (
              <StatusBadge tone="danger" icon={PhoneMissed}>
                Didn’t connect
              </StatusBadge>
            ),
            count: outcomes.notConnected,
          },
          ...(outcomes.inProgress > 0
            ? [
                {
                  key: 'in-progress',
                  label: (
                    <StatusBadge tone="info" icon="live">
                      In progress
                    </StatusBadge>
                  ),
                  count: outcomes.inProgress,
                },
              ]
            : []),
        ]}
      />
      {/* Only once some call has a reason of its own: a list of "other" alone says nothing. */}
      {outcomes.reasons.some((reason) => reason.label !== GENERIC_MISS) ? (
        <>
          <h3 className="mb-3 mt-7 text-label font-semibold text-text">Why calls didn’t connect</h3>
          <ShareBars
            label="Why calls didn’t connect"
            total={outcomes.notConnected}
            // Most first, "other" last whatever its count.
            rows={[...outcomes.reasons]
              .sort((a, b) => Number(a.label === GENERIC_MISS) - Number(b.label === GENERIC_MISS))
              .map((reason) => ({
                key: reason.key,
                label: (
                  <span className="text-text-2">
                    {reason.label === GENERIC_MISS ? 'Other or not recorded' : reason.label}
                  </span>
                ),
                count: reason.count,
              }))}
          />
        </>
      ) : null}
    </section>
  );
}

interface JobRow {
  id: string;
  title: string;
  meta: string;
  href: string;
  /** One value per column after the name; '' where a count doesn't apply. */
  cells: (number | '')[];
  /** The same counts as one line, for phones. */
  phone: string;
}

const countOf = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function ByJob({ jobs }: { jobs: ReportJob[] }) {
  const { labels } = useUseCase();
  const work = labels.workItem.one.toLowerCase();
  const contact = { one: labels.contact.one.toLowerCase(), many: labels.contact.many.toLowerCase() };
  const showPeople = jobs.every((j) => j.stages);
  const heads = [...(showPeople ? [labels.contact.many] : []), 'Calls', 'Minutes', 'Didn’t connect'];

  const rows: JobRow[] = jobs.map((j) => {
    const people = j.stages?.all;
    return {
      id: j.jobId,
      title: j.title,
      meta: JOB_STATUS_LABEL[j.status as keyof typeof JOB_STATUS_LABEL] ?? 'Unknown',
      href: `/jobs/${toPublicId(j.jobId)}/people`,
      cells: [...(showPeople ? [people ?? ('' as const)] : []), j.calls.total, j.calls.minutes, j.calls.notConnected],
      phone: [
        ...(people === undefined ? [] : [countOf(people, contact.one, contact.many)]),
        countOf(j.calls.total, 'call', 'calls'),
        `${j.calls.minutes} min`,
        ...(j.calls.notConnected ? [`${j.calls.notConnected} didn’t connect`] : []),
      ].join(' · '),
    };
  });

  return (
    <section aria-labelledby="analytics-by-job">
      <div className="mb-3">
        <h2 id="analytics-by-job" className="m-0 text-section text-text">
          By {work}
        </h2>
      </div>
      <ListRows
        aria-label={`By ${work}`}
        columns={`minmax(0,1fr) repeat(${heads.length}, minmax(6rem, auto))`}
        header={
          <>
            <span>{labels.workItem.one}</span>
            {heads.map((head) => (
              <span key={head} className="text-right">
                {head}
              </span>
            ))}
          </>
        }
      >
        {rows.map((row) => (
          <ListRow key={row.id}>
            <ListRowPrimary title={row.title} meta={row.meta} href={row.href} />
            {row.cells.map((value, index) => (
              <ListCell key={heads[index]} className="text-right tabular-nums text-text max-md:hidden">
                {value}
              </ListCell>
            ))}
            {row.phone ? <ListCell className="md:hidden">{row.phone}</ListCell> : null}
          </ListRow>
        ))}
      </ListRows>
    </section>
  );
}

/** The calls card with its chart, two cards and the job rows, in their own geometry. */
function AnalyticsSkeleton() {
  return (
    <SkeletonGroup>
      <div className="space-y-6">
        <div className={CARD}>
          <Skeleton className="h-4 w-36 rounded-pill" />
          <div className="mt-5 flex items-end justify-between gap-6">
            <Skeleton className="h-12 w-32" />
            <div className="hidden gap-10 sm:flex">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-10 w-20" />
              ))}
            </div>
          </div>
          <Skeleton className="mt-8 h-36 w-full sm:h-44" />
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className={cn(CARD, 'space-y-4')}>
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
