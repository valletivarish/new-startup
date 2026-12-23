'use client';

/** A campaign's Results tab: the same counting as Reports, for this campaign's calls. */

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { CARD, CostFigures, DaysCard, Figure, Figures, GoalFigure, NoCalls, ResultsCard } from '@/components/analytics/call-numbers';
import { getCampaignReport, reportsKey } from '@/components/analytics/reports-api';
import { callsLink, countText, percentText } from '@/components/analytics/report-words';
import { LoadError } from '@/components/shared/load-error';
import { PrepareDownload } from '@/components/shared/prepare-download';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonRows } from '@/components/ui/skeleton';
import { POLL_MS } from './campaign-page';
import type { Campaign } from './api';
import { minutesUsedWords } from './words';

export function CampaignResults({ campaign, can }: { campaign: Campaign; can: (permission: string) => boolean }) {
  const allowed = can('analytics.read');
  const live = campaign.state === 'running' || campaign.counts.calling > 0;
  const report = useQuery({
    queryKey: [...reportsKey, 'campaign', campaign.id],
    queryFn: () => getCampaignReport(campaign.id),
    enabled: allowed,
    refetchInterval: live ? POLL_MS : false,
  });
  if (!allowed) return <EmptyState icon={<Lock />} title="Results aren’t shared with you" description="Ask an admin of your company to give you access to reports." />;
  if (report.isError && !report.data) return <LoadError error={report.error} context="load the results" onRetry={() => void report.refetch()} retrying={report.isFetching} />;
  if (!report.data) return <SkeletonRows rows={5} />;
  const r = report.data;
  const href = callsLink({ campaignId: campaign.id });

  return (
    <div className="grid gap-6">
      {campaign.actions.includes('download') ? <PrepareDownload request={{ kind: 'campaign', campaignId: campaign.id }} label="Download results" /> : null}
      <section aria-labelledby="camp-figures" className={CARD}>
        <h2 id="camp-figures" className="m-0 mb-5 text-title font-semibold text-text">
          Results so far
        </h2>
        <Figures>
          {/* A draft holds no people yet: they are copied from the lists when it starts. */}
          {campaign.state === 'draft' ? null : <Figure label="People" value={r.people.people} />}
          {campaign.state === 'draft' ? null : <Figure label="Not yet called" value={r.people.waiting} />}
          <Figure label="Phoned" value={r.dialled} />
          <Figure label="Picked up" value={r.answered} note={`${percentText(r.answerRate)} of those phoned`} />
          <Figure label="Talked to the end" value={r.completed} note={`${percentText(r.completionRate)} of those who picked up`} />
          <GoalFigure goal={r.goal} />
          <CostFigures {...minutesUsedWords(campaign)} minutes={r.minutesUsed} rupees={null} />
          <Figure label="Calls" value={r.calls.toLocaleString('en-IN')} href={href} note="Open them on Calls" />
        </Figures>
      </section>
      {r.calls === 0 ? (
        <NoCalls title="No calls yet" description={campaign.state === 'draft' ? 'Results show here once the campaign has run.' : `${countText(r.people.people, 'person', 'people')} will be called once the campaign runs. Results show here as calls finish.`} />
      ) : (
        <>
          <ResultsCard numbers={r} />
          <DaysCard numbers={r} />
        </>
      )}
      <p className="m-0 text-meta text-text-3">
        These are this campaign’s calls only. <Link href="/reports" className="underline underline-offset-4">Reports</Link>{' '}
        {campaign.practice ? 'does not count practice calls, but they show here.' : 'counts all your real calls.'}
      </p>
    </div>
  );
}
