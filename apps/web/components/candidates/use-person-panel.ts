'use client';

/**
 * Everything one open person needs besides the row itself: their call history polling, placing a
 * call, saving a mobile number, the decision with its reason, and the stage history. The job's
 * board and the person's own page (/people/[id]) both drive the same CandidateDetailSheet with it,
 * so a call placed or a decision made behaves the same in both.
 */

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { toast } from 'sonner';
import { SHEET_TOASTER } from '@/components/ui/toaster';
import {
  formatApiError,
  getAgent,
  listCandidateStageHistory,
  reconcileVoiceSession,
  startOutboundCall,
  updateCandidate,
  type CandidateStage,
  type CandidateStageHistoryEvent,
  type Job,
  type JobCandidateAssignment,
} from '@/lib/api';
import { toUserMessage } from '@/lib/errors';
import { useTelephony } from '@/features/telephony/use-telephony';
import type { CandidateLiveOutbound, CandidateSheetTab } from './CandidateDetailSheet';
import { decisionDone, isStage } from './decisions';
import type { Decision } from './save-decisions';

/** Where a person's sheet opens: their results once called, else the call, else their details. */
export function defaultSheetTab(row: JobCandidateAssignment | undefined, canScreen: boolean): CandidateSheetTab {
  const called = row?.callStatus === 'completed' || row?.callStatus === 'failed' || row?.callStatus === 'calling';
  return called ? 'results' : canScreen ? 'screen' : 'overview';
}

/** Whether the job's call setup is published. null until known; 'unknown' when it couldn't be read. */
export function useAgentPublished(agentId: string | null | undefined): boolean | 'unknown' | null {
  const [published, setPublished] = useState<boolean | 'unknown' | null>(null);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!agentId) {
        if (!cancelled) setPublished(false);
        return;
      }
      try {
        const agent = await getAgent(agentId);
        if (!cancelled) setPublished(agent.status === 'published');
      } catch {
        if (!cancelled) setPublished('unknown');
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [agentId]);
  return published;
}

type Notice = { kind: 'ok' | 'err'; text: string };

export function usePersonPanel({
  jobId,
  job,
  can,
  canScreen,
  candidateId,
  initialTab,
  rowOf,
  applyStatuses,
  touch,
  refresh,
}: {
  jobId: string;
  job: Job | null;
  can: (permission: string) => boolean;
  canScreen: boolean;
  /** The open person; null while no one is open. */
  candidateId: string | null;
  initialTab?: CandidateSheetTab | null;
  /** The row now, whoever holds the list. */
  rowOf: (candidateId: string) => JobCandidateAssignment | undefined;
  /** Saves decisions with an Undo toast; false when they didn't save. `after` runs once a change lands. */
  applyStatuses: (
    updates: Decision[],
    message: string,
    reason: string | undefined,
    toasterId: string,
  ) => Promise<boolean>;
  /** Something that Home's numbers and other lists show has changed. */
  touch: () => void;
  /** Reload the row (and the list around it). */
  refresh: () => Promise<unknown> | void;
}) {
  const telephony = useTelephony({ enabled: canScreen });
  const outboundPhone = telephony.data?.outboundPhone ?? false;
  const agentPublished = useAgentPublished(job?.agentId);

  // null: the tab follows the person (results once called, else calling).
  const [sheetTab, setSheetTab] = useState<CandidateSheetTab | null>(initialTab ?? null);
  const [sheetStageReason, setSheetStageReason] = useState('');
  const [stageHistory, setStageHistory] = useState<CandidateStageHistoryEvent[]>([]);
  const [stageHistoryLoading, setStageHistoryLoading] = useState(false);
  const [phoneDrafts, setPhoneDrafts] = useState<Record<string, string>>({});
  const [savingPhoneId, setSavingPhoneId] = useState<string | null>(null);
  const [callNoticeByCandidate, setCallNoticeByCandidate] = useState<Record<string, Notice>>({});
  const [callingCandidateId, setCallingCandidateId] = useState<string | null>(null);
  const [liveOutboundByCandidate, setLiveOutboundByCandidate] = useState<Record<string, CandidateLiveOutbound>>({});
  const [screenCandidate, setScreenCandidate] = useState<{ id: string; fullName: string } | null>(null);
  const outboundInFlight = useRef<Set<string>>(new Set());

  async function refreshStageHistory(id: string) {
    setStageHistoryLoading(true);
    try {
      const { events } = await listCandidateStageHistory(jobId, id);
      setStageHistory(events);
    } catch {
      setStageHistory([]);
    } finally {
      setStageHistoryLoading(false);
    }
  }

  useEffect(() => {
    // A reason typed for one person never rides along to the next.
    setSheetStageReason('');
    if (!candidateId) {
      setStageHistory([]);
      return;
    }
    void refreshStageHistory(candidateId);
    // Runs per person only; refreshStageHistory reads nothing else that changes.
  }, [candidateId, jobId]);

  const hasLiveOutbound = Object.values(liveOutboundByCandidate).some(
    (s) => s.status === 'pending' || s.status === 'active',
  );
  const liveOutboundRef = useRef(liveOutboundByCandidate);
  liveOutboundRef.current = liveOutboundByCandidate;
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const touchRef = useRef(touch);
  touchRef.current = touch;

  // Calls placed from here: poll each until it ends, then refresh the rows' tags.
  useEffect(() => {
    if (!hasLiveOutbound) return;
    let cancelled = false;

    async function pollLive() {
      const entries = Object.entries(liveOutboundRef.current).filter(
        ([, s]) => s.status === 'pending' || s.status === 'active',
      );
      if (entries.length === 0) return;
      let anyTerminal = false;
      for (const [id, live] of entries) {
        try {
          const { voiceSession } = await reconcileVoiceSession(live.agentId, live.voiceSessionId);
          if (cancelled) return;
          setLiveOutboundByCandidate((prev) => {
            const cur = prev[id];
            if (!cur || cur.voiceSessionId !== live.voiceSessionId) return prev;
            return {
              ...prev,
              [id]: {
                ...cur,
                status: voiceSession.status,
                startedAt: voiceSession.startedAt ?? cur.startedAt,
                failureReason: voiceSession.failureReason ?? null,
              },
            };
          });
          if (voiceSession.status === 'ended' || voiceSession.status === 'failed') anyTerminal = true;
        } catch {
          // Keep the last known status; the next tick retries.
        }
      }
      if (!cancelled && anyTerminal) {
        touchRef.current();
        await refreshRef.current();
      }
    }

    void pollLive();
    const id = window.setInterval(() => void pollLive(), 4000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [hasLiveOutbound, jobId]);

  async function onOutbound(id: string) {
    if (outboundInFlight.current.has(id)) return;
    if (!job?.agentId) {
      setCallNoticeByCandidate((prev) => ({
        ...prev,
        [id]: { kind: 'err', text: 'This job has no call setup yet. Add one in Set up, then call.' },
      }));
      return;
    }
    outboundInFlight.current.add(id);
    setCallingCandidateId(id);
    setCallNoticeByCandidate((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setLiveOutboundByCandidate((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      const result = await startOutboundCall(jobId, id);
      setLiveOutboundByCandidate((prev) => ({
        ...prev,
        [id]: {
          voiceSessionId: result.voiceSessionId,
          agentId: job.agentId!,
          status: result.voiceSession?.status ?? 'pending',
          // Until the first poll brings the call's own start time.
          startedAt: new Date().toISOString(),
        },
      }));
      touch();
      await refresh();
    } catch (e) {
      setCallNoticeByCandidate((prev) => ({
        ...prev,
        [id]: { kind: 'err', text: formatApiError(e, 'Couldn’t start the call. Try again in a moment.') },
      }));
    } finally {
      outboundInFlight.current.delete(id);
      setCallingCandidateId(null);
    }
  }

  async function onSavePhone(id: string) {
    const phone = (phoneDrafts[id] ?? '').trim() || null;
    setSavingPhoneId(id);
    try {
      await updateCandidate(id, { phone });
      await refresh();
      setPhoneDrafts((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      toast.success(phone ? 'Mobile number saved' : 'Mobile number removed', { toasterId: SHEET_TOASTER });
    } catch (e) {
      const m = toUserMessage(e, 'save the mobile number');
      toast.error(m.title, { description: m.detail, toasterId: SHEET_TOASTER });
    } finally {
      setSavingPhoneId(null);
    }
  }

  async function onAssignmentStatusChange(id: string, status: CandidateStage) {
    const row = rowOf(id);
    if (!row || !isStage(row.status) || row.status === status) return;
    const name = row.candidate.fullName;
    const saved = await applyStatuses(
      [{ candidateId: id, status, previous: row.status, name }],
      decisionDone(status, name),
      sheetStageReason,
      SHEET_TOASTER,
    );
    if (saved) setSheetStageReason('');
  }

  // A test call or a dial in flight holds the sheet on this person.
  const busy = Boolean(candidateId) && (callingCandidateId === candidateId || screenCandidate?.id === candidateId);

  /** The props CandidateDetailSheet takes from this panel; the row, job and navigation are the host's. */
  const sheet = {
    can,
    canScreen,
    sheetStageReason,
    setSheetStageReason,
    onAssignmentStatusChange,
    stageHistory,
    stageHistoryLoading,
    phoneDrafts,
    setPhoneDrafts: setPhoneDrafts as Dispatch<SetStateAction<Record<string, string>>>,
    savingPhoneId,
    onSavePhone,
    callingCandidateId,
    onOutbound,
    agentPublished: agentPublished === true,
    outboundPhone,
    screenCandidate,
    setScreenCandidate,
  };

  return {
    sheet,
    sheetTab,
    setSheetTab,
    busy,
    refreshStageHistory,
    callNoticeFor: (id: string) => callNoticeByCandidate[id],
    liveOutboundFor: (id: string) => liveOutboundByCandidate[id],
    outboundPhone,
    agentPublished,
  };
}
