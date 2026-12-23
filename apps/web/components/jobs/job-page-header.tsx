'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { ArrowRight, Check, ChevronDown } from 'lucide-react';
import { listJobs } from '@/lib/api';
import { toPublicId } from '@/lib/public-id';
import { MENU } from '../layout/app-shell/parts';
import { ALL_CAUGHT_UP, type JobTabKey } from '../../features/readiness/next-action';
import { callsAreTestOnly } from '../../features/readiness/model';
import { useJobReadiness } from '../../features/readiness/use-job-readiness';
import { Breadcrumb } from '../ui/breadcrumb';
import { Button } from '../ui/button';
import { StatusTag } from '../ui/state-tag';
import { RealCallsOff } from '@/components/calling/real-calls-off';
import { JobTabs } from './job-tabs';

/**
 * The job's header: title and status, the Set up / People / Review tabs with counts, then one
 * slim Next line with its one button. Notices live in the tab's content, not above the tabs.
 */
export function JobPageHeader({
  jobId,
  title,
  status,
  current,
  readiness,
  actions,
  nextHere,
  workItemLabel = 'Jobs',
}: {
  /** The id used in URLs. */
  jobId: string;
  title: string;
  status: string | null | undefined;
  current: JobTabKey;
  /** One line on whether the job is ready for calls. */
  readiness?: ReactNode;
  /** Page actions: right of the title from md, below it on phones. */
  actions?: ReactNode;
  /** The Next step is on this very tab: a button that does it here, instead of the line standing alone. */
  nextHere?: { label: string; onClick: () => void };
  workItemLabel?: string;
}) {
  const job = useJobReadiness(jobId);
  const { next, counts } = job;
  const testOnly = callsAreTestOnly(job.readiness);
  return (
    <div className="mb-6">
      <Breadcrumb items={[{ label: workItemLabel, href: '/jobs' }, { label: title }]} className="mb-2 md:hidden" />
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="m-0 min-w-0 text-page text-text [overflow-wrap:anywhere]">
              <JobSwitcher jobId={jobId} title={title} current={current} />
            </h1>
            <StatusTag domain="job" value={testOnly && status === 'open' ? 'open_test_only' : status} />
          </div>
          {/* One sentence, once, while real calls are off; otherwise the page's own readiness line. */}
          {testOnly && !readiness ? (
            <RealCallsOff className="mt-2 text-meta" />
          ) : (
            // Always the line's height, so the tabs below stay put when switching between tabs.
            <div className="mt-2 min-h-6 text-body text-text-2">{readiness}</div>
          )}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>

      <div className="mt-4">
        <JobTabs
          jobId={jobId}
          current={current}
          counts={counts ? { people: counts.total, review: counts.toReview } : undefined}
        />
      </div>

      {next ? (
        // One slim line: the step as text, one button. The only filled button on the page.
        <div className="mt-4 flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="m-0 min-w-0 text-body font-medium text-text">
            {next.label === ALL_CAUGHT_UP ? ALL_CAUGHT_UP : `Next: ${next.label}`}
          </p>
          {next.label === ALL_CAUGHT_UP ? null : next.href === `/jobs/${jobId}/${current}` ? (
            nextHere ? (
              <Button type="button" size="sm" onClick={nextHere.onClick}>
                {nextHere.label}
                <ArrowRight aria-hidden strokeWidth={1.5} />
              </Button>
            ) : null
          ) : (
            <Button asChild size="sm">
              <Link href={next.href}>
                {next.label}
                <ArrowRight aria-hidden strokeWidth={1.5} />
              </Link>
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** The job's title opens a list of the other jobs, so switching jobs keeps you on the same tab. */
function JobSwitcher({ jobId, title, current }: { jobId: string; title: string; current: JobTabKey }) {
  const jobs = useQuery({ queryKey: ['jobs', 'switcher'], queryFn: listJobs, staleTime: 60_000 });
  const list = (jobs.data?.jobs ?? []).filter((j) => j.status !== 'closed' || toPublicId(j.id) === jobId);
  if (list.length < 2) return <>{title}</>;
  return (
    <Menu.Root>
      <Menu.Trigger className="inline-flex max-w-full items-center gap-2 rounded-input text-left hover:text-text-2">
        <span className="min-w-0">{title}</span>
        <ChevronDown aria-hidden strokeWidth={1.5} className="size-5 shrink-0 text-text-3" />
        <span className="sr-only">Switch job</span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={8} collisionPadding={12} aria-label="Switch job" className={MENU.panel}>
          {list.map((j) => {
            const id = toPublicId(j.id);
            return (
              <Menu.Item key={j.id} asChild className={MENU.item}>
                <Link href={`/jobs/${id}/${current}`}>
                  <span className="min-w-0 flex-1 truncate">{j.title}</span>
                  {id === jobId ? <Check aria-hidden strokeWidth={1.5} /> : null}
                </Link>
              </Menu.Item>
            );
          })}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
