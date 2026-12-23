'use client';

import { CallingDayStrip } from '@/components/home/calling-day';
import { ActivityDashboardPlaceholder, CallsOverTime, hasActivity, Pipeline, TODAY_FIGURES, TodayNumbers, Usage, useHiringActivity } from '@/components/home/activity';
import { Suspense, useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { BriefcaseBusiness, LayoutGrid, Lock, Plus } from 'lucide-react';
import { CustomDashboard, useDashboardPrefs, type Widget } from '@/components/home/custom-dashboard';
import { AppShell } from '@/components/AppShell';
import { FirstScreen } from '@/components/home/first-run';
import { useFirstGoal } from '@/components/home/first-goal';
import { useTelephony } from '@/features/telephony/use-telephony';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Field, Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { PageHeader, PageMain } from '@/components/ui/page-header';
import { SkeletonPage, SkeletonRows, useHeldLoading } from '@/components/ui/skeleton';
import { createJob } from '@/lib/api';
import { messageText, toUserMessage } from '@/lib/errors';
import { hiringPeopleQueryKey, useHomeSnapshot, useJobsOverview } from '@/lib/hiring-people';
import { toPublicId } from '@/lib/public-id';
import { useMe } from '@/lib/use-me';
import { useUseCase } from '@/lib/use-cases';
import { JobList } from './job-list';
import { LiveCalls } from './live-calls';
import { NeedsYou, NeedsYouPlaceholder } from './needs-you';

/*
  Jobs is home: what needs you first (three rows, then Show all), then every job as a row with
  who is on it, its status and one Next: line from the same readiness model as the job's banner.
  A new company sees the first-steps screen instead.
*/

const noSubscribe = () => () => {};

export default function JobsPage() {
  return (
    // useSearchParams (?create=1 from Home) needs a Suspense boundary.
    <Suspense
      fallback={
        <AppShell profile={null}>
          <PageMain>
            <SkeletonPage rows={4} />
          </PageMain>
        </AppShell>
      }
    >
      <JobsPageInner />
    </Suspense>
  );
}

function JobsPageInner() {
  const me = useMe();
  const searchParams = useSearchParams();
  const { labels } = useUseCase();
  const [creating, setCreating] = useState(() => searchParams.get('create') === '1');

  useEffect(() => {
    if (searchParams.get('create') === '1') setCreating(true);
  }, [searchParams]);

  // The list hydrates after the account may already have loaded: render the server's pending view first.
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  const mePending = !hydrated || me.isPending;
  const permissions = (hydrated ? me.data?.activeOrganization?.permissions : undefined) ?? [];
  const canRead = permissions.includes('jobs.read');
  const canCreate = permissions.includes('jobs.create');
  const jobs = useJobsOverview(canRead);
  const home = useHomeSnapshot(me.data);
  const activity = useHiringActivity(canRead);
  const can = (permission: string) => permissions.includes(permission);
  // Pending stays true while the query waits on permission; only a fetch in flight is loading.
  const loading = useHeldLoading(mePending || (jobs.isPending && jobs.fetchStatus !== 'idle'));
  const dash = useDashboardPrefs(me.data?.activeOrganization?.id, me.data?.user.id);
  const [editing, setEditing] = useState(false);

  // Drawn at once, disabled while permissions load, so the header doesn't change when they arrive.
  // No job of their own yet (none at all, or only the sample): the setup steps carry the one Create button.
  const onlySample = Boolean(jobs.data && jobs.data.jobs.every((j) => j.isSample));
  const telephony = useTelephony({ enabled: can('calls.initiate') });
  // Someone who came to call customers or answer a phone, with no job of their own, is not shown hiring.
  const [goal] = useFirstGoal(me.data?.activeOrganization?.id);
  const elsewhere = onlySample && (goal === 'customers' || goal === 'phone');
  const createButton = canCreate || mePending ? (
    <Button type="button" data-tour="create-job" disabled={!canCreate} onClick={() => setCreating(true)}>
      <Plus aria-hidden strokeWidth={1.5} />
      Create {labels.workItem.one.toLowerCase()}
    </Button>
  ) : null;

  // The default board: what's live and what needs you first, then the jobs, then the numbers.
  const act = activity.data && hasActivity(activity.data) ? activity.data : null;
  const actLoading = activity.isPending && activity.fetchStatus !== 'idle';
  const ROWS = [
    { value: '5', label: '5' },
    { value: '10', label: '10' },
    { value: 'all', label: 'All' },
  ];
  const ONOFF = [
    { value: 'on', label: 'Show' },
    { value: 'off', label: 'Hide' },
  ];
  const rows = (v: string | undefined) => (v && v !== 'all' ? Number(v) : undefined);
  const hiringWidgets = (): Widget[] => [
    {
      id: 'calling-hours',
      title: 'Calling hours today',
      note: 'When HRVoice may phone people today. Shows once phone calls are set up.',
      cols: 4,
      render: () => (telephony.data?.outboundPhone ? <CallingDayStrip /> : null),
    },
    {
      id: 'live-calls',
      title: 'Calls happening now',
      note: 'Calls in progress, with a way to end one. Empty when no call is live.',
      cols: 4,
      render: () => <LiveCalls enabled={can('agents.sessions.read')} canEnd={can('calls.initiate') || can('agents.test')} />,
    },
    {
      id: 'needs-you',
      title: 'Needs you',
      note: 'People to review, calls that didn’t connect and people not called yet.',
      cols: 4,
      render: () =>
        activity.data && !hasActivity(activity.data) ? null : home.data ? (
          <NeedsYou snapshot={home.data} can={can} />
        ) : home.isPending && home.fetchStatus !== 'idle' ? (
          <NeedsYouPlaceholder />
        ) : null,
    },
    {
      id: 'jobs',
      title: labels.workItem.many,
      note: 'Every job with its people, status and next step.',
      cols: 4,
      options: [
        {
          key: 'which',
          label: 'Jobs shown',
          choices: [
            { value: 'all', label: 'All jobs' },
            { value: 'open', label: 'Open jobs only' },
          ],
          default: 'all',
        },
        { key: 'rows', label: 'How many', choices: ROWS, default: 'all' },
      ],
      render: (o) => {
        if (!jobs.data) return null;
        const list = jobs.data.jobs.filter((j) => o.which !== 'open' || j.status.startsWith('open')).slice(0, rows(o.rows));
        return list.length ? (
          <JobList jobs={list} funnels={jobs.data.funnels} testOnly={Boolean(telephony.data && !telephony.data.openOutbound)} />
        ) : (
          <p className="m-0 rounded-card border border-border px-5 py-6 text-meta text-text-3">No active jobs right now.</p>
        );
      },
    },
    {
      id: 'today',
      title: 'Today’s numbers',
      note: 'Calls today, people waiting for your decision, people who meet all requirements, calls waiting to go out. A figure that is zero is left out.',
      cols: 4,
      options: TODAY_FIGURES.map((f) => ({ key: f.key, label: f.label, choices: ONOFF, default: 'on' })),
      render: (o) =>
        act ? (
          <TodayNumbers className="mt-6" today={act.today} show={TODAY_FIGURES.filter((f) => o[f.key] !== 'off').map((f) => f.key)} />
        ) : actLoading ? (
          <ActivityDashboardPlaceholder />
        ) : null,
    },
    {
      id: 'calls-chart',
      offByDefault: true,
      title: 'Calls by day',
      note: 'Calls placed each day and how they ended. Shows after the first calls.',
      cols: 2,
      options: [
        {
          key: 'days',
          label: 'Days',
          choices: [
            { value: '7', label: 'Last 7 days' },
            { value: '14', label: 'Last 14 days' },
            { value: '30', label: 'Last 30 days' },
          ],
          default: '30',
        },
        { key: 'breakdown', label: 'How calls ended', choices: ONOFF, default: 'on' },
      ],
      render: (o) =>
        act ? <CallsOverTime daily={act.daily} lastDays={Number(o.days) || 30} breakdown={o.breakdown !== 'off'} /> : null,
    },
    {
      id: 'usage',
      offByDefault: true,
      title: 'Usage',
      note: 'Call minutes this month and how close you are to the call limits.',
      cols: 2,
      options: [
        { key: 'minutes', label: 'Call minutes this month', choices: ONOFF, default: 'on' },
        { key: 'limits', label: 'Call limits', choices: ONOFF, default: 'on' },
      ],
      render: (o) =>
        act?.usage && (o.minutes !== 'off' || o.limits !== 'off') ? (
          <Usage usage={act.usage} minutes={o.minutes !== 'off'} limits={o.limits !== 'off'} />
        ) : null,
    },
    {
      id: 'pipeline',
      offByDefault: true,
      title: 'Where each job stands',
      note: 'For each open or draft job: people, called, and how many meet all, need a look or don’t meet.',
      cols: 4,
      options: [{ key: 'rows', label: 'How many jobs', choices: ROWS, default: 'all' }],
      render: (o) => (act ? <Pipeline jobs={act.pipeline} rows={rows(o.rows)} /> : null),
    },
  ];
  const dashboardShown = !loading && canRead && Boolean(jobs.data?.jobs.length) && !me.isError;

  let body: ReactNode = <SkeletonRows rows={4} />;
  if (me.isError) {
    const m = toUserMessage(me.error, 'load your account');
    body = <ErrorState title={m.title} cause={m.detail} onRetry={() => void me.refetch()} retrying={me.isFetching} />;
  } else if ((!me.data && me.fetchStatus === 'paused') || (!jobs.data && jobs.fetchStatus === 'paused')) {
    // Offline before anything loaded. With data on screen, the shell's offline banner says so.
    body = <ErrorState variant="offline" onRetry={() => void (me.data ? jobs.refetch() : me.refetch())} />;
  } else if (loading) {
    body = <SkeletonRows rows={4} />;
  } else if (!canRead) {
    body = (
      <EmptyState
        icon={<Lock />}
        title={`You can’t see ${labels.workItem.many.toLowerCase()} in this company yet`}
        description="Ask an admin of your company to give you access."
      />
    );
  } else if (jobs.data) {
    body = (
      <>
        {jobs.isRefetchError ? (
          <Alert
            kind="warning"
            title={`Couldn’t refresh ${labels.workItem.many.toLowerCase()}`}
            action={
              <Button variant="secondary" size="sm" loading={jobs.isFetching} onClick={() => void jobs.refetch()}>
                Retry
              </Button>
            }
          >
            This list is from the last time it loaded.
          </Alert>
        ) : null}
        {elsewhere && home.data ? (
          <FirstScreen snapshot={home.data} can={can} />
        ) : onlySample && home.data && jobs.data.jobs.length > 0 ? (
          // A new workspace has only the sample job: the setup steps still lead, without counting the sample.
          <div className="mb-8">
            <FirstScreen
              snapshot={{ ...home.data, jobs: 0, openJobs: 0, firstJobId: null, candidates: 0 }}
              can={can}
            />
          </div>
        ) : null}
        {elsewhere && home.data ? null : jobs.data.jobs.length === 0 && home.data ? (
          <FirstScreen snapshot={home.data} can={can} />
        ) : jobs.data.jobs.length === 0 ? (
          <EmptyState
            icon={<BriefcaseBusiness />}
            title={`No ${labels.workItem.many.toLowerCase()} yet`}
            description={`Create a ${labels.workItem.one.toLowerCase()}, add its description and the questions to ask. Then add ${labels.contact.many.toLowerCase()} and call them.`}
            action={createButton}
            className="rounded-card border border-border"
          />
        ) : (
          <CustomDashboard
            editing={editing}
            onDone={() => setEditing(false)}
            saveFailed={dash.saveFailed}
            layout={dash.prefs.layouts.hrvoice}
            onChange={(layout) => dash.update({ ...dash.prefs, layouts: { ...dash.prefs.layouts, hrvoice: layout } })}
            widgets={hiringWidgets()}
            onEdit={() => setEditing(true)}
          />
        )}
      </>
    );
  } else if (jobs.isError) {
    const m = toUserMessage(jobs.error, `load ${labels.workItem.many.toLowerCase()}`);
    body = <ErrorState title={m.title} cause={m.detail} onRetry={() => void jobs.refetch()} retrying={jobs.isFetching} />;
  }

  const customiseButton =
    dashboardShown && !editing && !elsewhere ? (
      <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
        <LayoutGrid aria-hidden strokeWidth={1.5} />
        Customise
      </Button>
    ) : null;

  return (
    <AppShell profile={me.data ?? null}>
      <PageMain>
        <PageHeader
          title={elsewhere ? 'Get started' : labels.workItem.many}
          accent={elsewhere ? undefined : 'you’re hiring for'}
          description={elsewhere ? undefined : 'Add a job and the people for it. HRVoice phones them, and you decide who to shortlist.'}
          // While the question is unanswered the header has the Create button; once a hiring company has chosen, its first steps carry it.
          actions={
            !customiseButton && onlySample && goal !== null ? undefined : (
              <div className="flex flex-wrap gap-3">
                {customiseButton}
                {onlySample && goal !== null ? null : createButton}
              </div>
            )
          }
        />
        {body}
        {canCreate ? <CreateJobDialog open={creating} onOpenChange={setCreating} /> : null}
      </PageMain>
    </AppShell>
  );
}

/** Title only: the description, questions and voice are the next page's steps. */
function CreateJobDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { labels } = useUseCase();
  const [title, setTitle] = useState('');
  const [titleError, setTitleError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const job = labels.workItem.one.toLowerCase();

  async function onCreate(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setTitleError(`Give the ${job} a title.`);
      return;
    }
    setBusy(true);
    setTitleError(null);
    setFormError(null);
    try {
      const created = await createJob({ title: title.trim() });
      void queryClient.invalidateQueries({ queryKey: hiringPeopleQueryKey });
      setTitle('');
      onOpenChange(false);
      router.push(`/jobs/${toPublicId(created.id)}`);
    } catch (e) {
      const m = toUserMessage(e, `create the ${job}`);
      const field = m.fieldErrors?.find((f) => f.field === 'title')?.message;
      if (field) setTitleError(field);
      else setFormError(messageText(m));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        // Whatever was complained about last time is not waiting when it opens again.
        if (!next) {
          setTitleError(null);
          setFormError(null);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent hideClose={busy}>
        <DialogHeader>
          <DialogTitle>Create a {job}</DialogTitle>
          <DialogDescription>
            Name it. Next you’ll add the description and the questions each call asks.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onCreate} noValidate className="grid gap-5">
          <Field label={`${labels.workItem.one} title`} error={titleError}>
            <Input
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (titleError) setTitleError(null);
              }}
              placeholder="For example, Warehouse supervisor"
              maxLength={200}
              autoComplete="off"
              autoFocus
            />
          </Field>
          {formError ? <Alert kind="error">{formError}</Alert> : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="secondary" disabled={busy}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" loading={busy}>
              Create {job}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
