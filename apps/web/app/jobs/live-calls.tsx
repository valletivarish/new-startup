'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LiveCallCard } from '../../components/shared/live-call-card';
import {
  endVoiceSession,
  listVoiceSessions,
  reconcileVoiceSession,
  type VoiceSession,
} from '../../lib/api';
import { toUserMessage } from '../../lib/errors';

/** Phone screens in progress. Browser tests belong to whoever is running them. */
export function liveCalls(sessions: readonly VoiceSession[]): VoiceSession[] {
  return sessions.filter((s) => (s.status === 'active' || s.status === 'pending') && s.channel === 'phone');
}

const SHOWN = 3;
const QUEUE_KEY = ['live-calls'] as const;

/**
 * "Live now": the calls in progress, each with how long it has run and End call. Shows nothing
 * while no call is on. While one is, the list refreshes every few seconds and each call is asked
 * for its latest result, as the old Calls page did.
 */
export function LiveCalls({ can }: { can: (permission: string) => boolean }) {
  const queryClient = useQueryClient();
  const canSee = can('agents.sessions.read');
  const canAct = can('calls.initiate') || can('agents.test');
  const [endingId, setEndingId] = useState<string | null>(null);
  const live = useRef<VoiceSession[]>([]);

  const query = useQuery({
    queryKey: QUEUE_KEY,
    enabled: canSee,
    queryFn: () => listVoiceSessions().then((r) => r.sessions),
    // A quiet check while nothing is on; a closer one during a call.
    refetchInterval: (q) => (q.state.data && liveCalls(q.state.data).length > 0 ? 5000 : 20000),
  });
  const calls = liveCalls(query.data ?? []);
  live.current = calls;

  const onCall = calls.length > 0;
  useEffect(() => {
    if (!onCall || !canAct) return;
    // Results arrive from the voice provider; ask for them, then show what came back.
    const id = window.setInterval(() => {
      void Promise.all(
        live.current.filter((s) => s.agentId).map((s) => reconcileVoiceSession(s.agentId!, s.id).catch(() => undefined)),
      ).then(() => queryClient.invalidateQueries({ queryKey: QUEUE_KEY }));
    }, 5000);
    return () => window.clearInterval(id);
  }, [onCall, canAct, queryClient]);

  async function end(session: VoiceSession) {
    if (!session.agentId) return;
    setEndingId(session.id);
    try {
      await endVoiceSession(session.agentId, session.id);
      await queryClient.invalidateQueries({ queryKey: QUEUE_KEY });
    } catch (e) {
      const m = toUserMessage(e, 'end the call');
      toast.error(m.title, { description: m.detail });
    } finally {
      setEndingId(null);
    }
  }

  if (calls.length === 0) return null;
  const cards = calls.slice(0, SHOWN);
  return (
    <section aria-labelledby="live-now" className="mb-6 space-y-3">
      <h2 id="live-now" className="m-0 text-section text-text">
        Live now
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((s) => (
          <LiveCallCard
            key={s.id}
            name={s.candidateName || 'A candidate'}
            workLabel={s.jobTitle ?? undefined}
            state={s.status}
            startedAt={s.startedAt}
            onEnd={canAct && s.agentId ? () => void end(s) : undefined}
            ending={endingId === s.id}
          />
        ))}
      </div>
      {calls.length > cards.length ? (
        <p className="m-0 text-meta text-text-3">
          Showing {cards.length} of {calls.length} calls in progress.
        </p>
      ) : null}
    </section>
  );
}
