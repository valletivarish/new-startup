'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bot, Lock, Plus } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { AssistantList } from '@/components/assistants/assistant-list';
import { listAssistants, type StartingPoint } from '@/components/assistants/assistants-api';
import { NewAssistantDialog, StartingPointCards, useStartingPoints } from '@/components/assistants/starting-points';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader, PageMain } from '@/components/ui/page-header';
import { Segmented } from '@/components/ui/segmented';
import { SkeletonRows, useHeldLoading } from '@/components/ui/skeleton';
import { toUserMessage } from '@/lib/errors';
import { useMe } from '@/lib/use-me';

/*
  Assistants: every assistant of the company as a row, the way Jobs lists jobs. Hiring is made on the Jobs page
  and linked from here. A company with none sees the starting points, not an empty table.
*/

export default function AssistantsPage() {
  const me = useMe();
  const permissions = me.data?.activeOrganization?.permissions;
  const can = (p: string) => permissions?.includes(p) ?? false;
  const canRead = can('agents.read');
  const canCreate = can('agents.create');
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [initial, setInitial] = useState<StartingPoint | null>(null);
  const list = useQuery({ queryKey: ['assistants', { archived }], queryFn: () => listAssistants(archived), enabled: canRead });
  // Needed for the empty page's cards; fetched only once there is nothing else to show.
  const empty = !archived && list.data?.agents.length === 0;
  const points = useStartingPoints(canCreate && empty);
  const loading = useHeldLoading(me.isPending || (list.isPending && list.fetchStatus !== 'idle'));

  const open = (p: StartingPoint | null) => {
    setInitial(p);
    setCreating(true);
  };

  let body;
  if (me.isError) {
    const m = toUserMessage(me.error, 'load your account');
    body = <ErrorState title={m.title} cause={m.detail} onRetry={() => void me.refetch()} retrying={me.isFetching} />;
  } else if (loading) {
    body = <SkeletonRows rows={4} />;
  } else if (!canRead) {
    body = <EmptyState icon={<Lock />} title="You can’t see assistants yet" description="Ask an admin of your company to give you access." />;
  } else if (list.isError) {
    const m = toUserMessage(list.error, 'load assistants');
    body = <ErrorState title={m.title} cause={m.detail} onRetry={() => void list.refetch()} retrying={list.isFetching} />;
  } else if (list.data && empty) {
    body = canCreate ? (
      <section aria-labelledby="start-title" className="grid gap-4">
        <div>
          <h2 id="start-title" className="m-0 text-md font-semibold text-text">
            What should the assistant do?
          </h2>
          <p className="mb-0 mt-1 text-text-2">Pick one to begin. You can change everything after.</p>
        </div>
        {points.data ? (
          <StartingPointCards points={points.data.startingPoints} onPick={open} hiring={can('jobs.create')} />
        ) : points.isError ? (
          <ErrorState title="Couldn’t load the starting points" cause="Check your connection, then try again." onRetry={() => void points.refetch()} retrying={points.isFetching} />
        ) : (
          <SkeletonRows rows={3} />
        )}
      </section>
    ) : (
      <EmptyState icon={<Bot />} title="No assistants yet" description="Someone who can create assistants will add the first one." className="rounded-card border border-border" />
    );
  } else if (list.data) {
    body = list.data.agents.length ? (
      <AssistantList assistants={list.data.agents} />
    ) : (
      <EmptyState icon={<Bot />} title="Nothing archived" description="Assistants you archive are kept here, with their calls." className="rounded-card border border-border" />
    );
  }

  return (
    <AppShell profile={me.data ?? null}>
      <PageMain>
        <PageHeader
          title="Assistants"
          description="An assistant makes or answers one kind of call for you."
          actions={
            canCreate && !empty ? (
              <Button type="button" onClick={() => open(null)}>
                <Plus aria-hidden strokeWidth={1.5} />
                New assistant
              </Button>
            ) : undefined
          }
        />
        {canRead && list.data && !empty ? (
          <Segmented
            label="Show assistants"
            options={[
              { value: 'active', label: 'Current' },
              { value: 'archived', label: 'Archived' },
            ]}
            value={archived ? 'archived' : 'active'}
            onValueChange={(v) => setArchived(v === 'archived')}
          />
        ) : null}
        {body}
        {canCreate ? <NewAssistantDialog open={creating} onOpenChange={setCreating} initial={initial} canCreateJobs={can('jobs.create')} /> : null}
      </PageMain>
    </AppShell>
  );
}
