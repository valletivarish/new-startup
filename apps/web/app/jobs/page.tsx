'use client';

import { CallingDayStrip } from '@/components/home/calling-day';
import { ActivityDashboard, ActivityDashboardPlaceholder, hasActivity, useHiringActivity } from '@/components/home/activity';
import { Suspense, useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { BriefcaseBusiness, Lock, Plus } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { GettingStarted } from '@/components/home/first-run';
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
  A new workspace sees the getting-started steps instead.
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

  // Drawn at once, disabled while permissions load, so the header doesn't change when they arrive.
  // No job of their own yet (none at all, or only the sample): the setup steps carry the one Create button.
  const onlySample = Boolean(jobs.data && jobs.data.jobs.every((j) => j.isSample));
  const telephony = useTelephony({ enabled: can('calls.initiate') });
  const createButton = canCreate || mePending ? (
    <Button type="button" data-tour="create-job" disabled={!canCreate} onClick={() => setCreating(true)}>
      <Plus aria-hidden strokeWidth={1.5} />
      Create {labels.workItem.one.toLowerCase()}
    </Button>
  ) : null;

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
        title={`You can’t see ${labels.workItem.many.toLowerCase()} in this workspace yet`}
        description="Ask a workspace admin to give you access."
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
        {onlySample && home.data && jobs.data.jobs.length > 0 ? (
          // A new workspace has only the sample job: the setup steps still lead, without counting the sample.
          <div className="mb-8">
            <GettingStarted
              snapshot={{ ...home.data, jobs: 0, openJobs: 0, firstJobId: null, candidates: 0 }}
              can={can}
            />
          </div>
        ) : null}
        {jobs.data.jobs.length === 0 && home.data ? (
          <GettingStarted snapshot={home.data} can={can} />
        ) : jobs.data.jobs.length === 0 ? (
          <EmptyState
            icon={<BriefcaseBusiness />}
            title={`No ${labels.workItem.many.toLowerCase()} yet`}
            description={`Create a ${labels.workItem.one.toLowerCase()}, add its description and the questions to ask. Then add ${labels.contact.many.toLowerCase()} and call them.`}
            action={createButton}
            className="rounded-card border border-border"
          />
        ) : (
          <>
            {/* Calling hours only matter once phone calls can go out; browser test calls work any time. */}
            {telephony.data?.outboundPhone ? <CallingDayStrip /> : null}
            <LiveCalls enabled={can('agents.sessions.read')} canEnd={can('calls.initiate') || can('agents.test')} />
            {activity.data && !hasActivity(activity.data) ? null : home.data ? (
              <NeedsYou snapshot={home.data} can={can} />
            ) : home.isPending && home.fetchStatus !== 'idle' ? (
              <NeedsYouPlaceholder />
            ) : null}
            {/* The jobs come first: they're what people open this page for. The numbers follow. */}
            <JobList jobs={jobs.data.jobs} funnels={jobs.data.funnels} />
            <div className="mt-10">
              {/* No calls yet: nothing here. The tour explains the page; Reports shows a labelled example. */}
              {activity.data && hasActivity(activity.data) ? (
                <ActivityDashboard activity={activity.data} />
              ) : activity.isPending && activity.fetchStatus !== 'idle' ? (
                <ActivityDashboardPlaceholder />
              ) : null}
            </div>
          </>
        )}
      </>
    );
  } else if (jobs.isError) {
    const m = toUserMessage(jobs.error, `load ${labels.workItem.many.toLowerCase()}`);
    body = <ErrorState title={m.title} cause={m.detail} onRetry={() => void jobs.refetch()} retrying={jobs.isFetching} />;
  }

  return (
    <AppShell profile={me.data ?? null}>
      <PageMain>
        <PageHeader
          title={labels.workItem.many}
          accent="you’re hiring for"
          description="Add a job and the people for it. HRVoice phones them, and you decide who moves forward."
          // With no jobs yet, the setup steps or the empty state carry the one Create button.
          actions={onlySample ? undefined : createButton}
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
