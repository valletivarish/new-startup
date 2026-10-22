'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { listAgents } from '@/lib/api';
import { toPublicId } from '@/lib/public-id';
import { SettingsCard } from './sections';

/**
 * The workspace's call setups (voice, language and how calls sound), each usable by any job.
 * ponytail: lists the existing setup pages; voice and language move onto the job itself later
 * (redesign slice 9), and this card goes with them.
 */
export function CallSetups({ canCreate }: { canCreate: boolean }) {
  const setups = useQuery({ queryKey: ['agents', 'settings'], queryFn: () => listAgents().then((r) => r.agents) });
  const live = (setups.data ?? []).filter((a) => a.status !== 'archived');
  return (
    <SettingsCard
      title="Call setups"
      description="The voice and language HRVoice uses on calls. Each job picks one in its Set up tab."
      footer={
        canCreate ? (
          <Button asChild size="sm" variant="secondary">
            <Link href="/agents/new">Create a call setup</Link>
          </Button>
        ) : null
      }
    >
      {setups.isLoading ? (
        <p className="m-0 text-text-2">Loading…</p>
      ) : setups.isError ? (
        <p className="m-0 text-text-2">Couldn’t load your call setups. Reload the page to try again.</p>
      ) : live.length === 0 ? (
        <p className="m-0 text-text-2">No call setup yet. Create one so your jobs can make calls.</p>
      ) : (
        <ul role="list" className="m-0 grid list-none gap-2 p-0">
          {live.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-3 rounded-input border border-border px-3 py-2">
              <span className="min-w-0 truncate text-text">{a.name}</span>
              <span className="flex shrink-0 items-center gap-3">
                <span className="text-caption text-text-3">{a.status === 'published' ? 'Ready' : 'Not ready yet'}</span>
                <Link href={`/agents/${toPublicId(a.id)}`} className="text-meta font-medium text-text underline underline-offset-4">
                  Change
                </Link>
              </span>
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}
