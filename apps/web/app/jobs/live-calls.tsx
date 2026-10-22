'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LiveCallCard } from '../../components/shared/live-call-card';
import { endVoiceSession, listVoiceSessions } from '../../lib/api';
import { toUserMessage } from '../../lib/errors';
import { liveCalls, liveCallsInterval } from './live-calls-model';

const KEY = ['live-calls'] as const;
const MAX_CARDS = 3;

/** Calls in progress, with End call for people who may place or test calls. Draws nothing while no call is live. */
export function LiveCalls({ enabled, canEnd }: { enabled: boolean; canEnd: boolean }) {
  const queryClient = useQueryClient();
  const [ending, setEnding] = useState<string | null>(null);
  const sessions = useQuery({
    queryKey: KEY,
    queryFn: async () => (await listVoiceSessions()).sessions,
    enabled,
    refetchInterval: (q) => liveCallsInterval(liveCalls(q.state.data).length > 0),
  });
  const live = liveCalls(sessions.data);
  if (live.length === 0) return null;
  const cards = live.slice(0, MAX_CARDS);
  return (
    <section aria-labelledby="live-calls" className="mb-6 space-y-3">
      <h2 id="live-calls" className="m-0 text-section text-text">
        Calls in progress
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((s) => (
          <LiveCallCard
            key={s.id}
            name={s.candidateName || 'Test call'}
            workLabel={s.jobTitle ?? undefined}
            state={s.status}
            startedAt={s.startedAt}
            ending={ending === s.id}
            onEnd={
              canEnd && s.agentId
                ? async () => {
                    setEnding(s.id);
                    try {
                      await endVoiceSession(s.agentId!, s.id);
                      await queryClient.invalidateQueries({ queryKey: KEY });
                    } catch (e) {
                      const m = toUserMessage(e, 'end the call');
                      toast.error(m.title, { description: m.detail });
                    } finally {
                      setEnding(null);
                    }
                  }
                : undefined
            }
          />
        ))}
      </div>
      {live.length > cards.length ? (
        <p className="m-0 text-meta text-text-3">
          Showing {cards.length} of {live.length} calls in progress.
        </p>
      ) : null}
    </section>
  );
}
