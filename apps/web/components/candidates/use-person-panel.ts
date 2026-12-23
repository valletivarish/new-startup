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
  cancelFollowUp,
  confirmCandidateConsent,
  deleteCandidate,
  formatApiError,
  consentQuestion,
  isConsentRequired,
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
  afterDelete,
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
  /** A deleted person can't stay open: the host closes the sheet before anything asks for them again. */
  afterDelete?: () => void;
}) {
  const telephony = useTelephony({ enabled: canScreen });
  // Real calls are on only when the line is open as well as connected.
  const outboundPhone = Boolean(telephony.data?.outboundPhone && telephony.data.openOutbound);

  // null: the tab follows the person (results once called, else calling).
  const [sheetTab, setSheetTab] = useState<CandidateSheetTab | null>(initialTab ?? null);
  const [sheetStageReason, setSheetStageReason] = useState('');
  const [stageHistory, setStageHistory] = useState<CandidateStageHistoryEvent[]>([]);
  const [stageHistoryLoading, setStageHistoryLoading] = useState(false);
  const [phoneDrafts, setPhoneDrafts] = useState<Record<string, string>>({});
  const [savingPhoneId, setSavingPhoneId] = useState<string | null>(null);
  const [callNoticeByCandidate, setCallNoticeByCandidate] = useState<Record<string, Notice>>({});
  const [callingCandidateId, setCallingCandidateId] = useState<string | null>(null);
  const [consentAsk, setConsentAsk] = useState<{ id: string; title: string; body: string } | null>(null);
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
  const afterDeleteRef = useRef(afterDelete);
  afterDeleteRef.current = afterDelete;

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
        [id]: { kind: 'err', text: 'This job isn’t ready to call yet. Reload the page and try again.' },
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
      // The company has not said this person agreed to be called: ask, then place the call.
      if (isConsentRequired(e)) setConsentAsk({ id, ...consentQuestion(e, rowOf(id)?.candidate?.fullName ?? 'this person') });
      else
        setCallNoticeByCandidate((prev) => ({
          ...prev,
          [id]: { kind: 'err', text: formatApiError(e, 'Couldn’t start the call. Try again in a moment.') },
        }));
    } finally {
      outboundInFlight.current.delete(id);
      setCallingCandidateId(null);
    }
  }

  /** The question from consentQuestion. Yes records it, then places the call; No leaves things as they were. */
  async function onConsentAnswer(id: string, agreed: boolean) {
    if (!agreed) return void setConsentAsk(null);
    try {
      await confirmCandidateConsent(jobId, id);
      setConsentAsk(null);
      await onOutbound(id);
    } catch (e) {
      const m = toUserMessage(e, 'save that');
      toast.error(m.title, { description: m.detail, toasterId: SHEET_TOASTER });
    }
  }

  /** Removes the person and everything kept about them; the host's list drops them. */
  async function onDeletePerson(id: string) {
    await deleteCandidate(id);
    afterDeleteRef.current?.();
    touchRef.current();
    await refreshRef.current();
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

  /** HR cancelled the call HRVoice had planned: the row and the lists drop it. */
  async function onCancelFollowUp(id: string) {
    try {
      await cancelFollowUp(jobId, id);
      toast.success('Cancelled. HRVoice won’t call again.', { toasterId: SHEET_TOASTER });
    } catch (e) {
      const m = toUserMessage(e, 'cancel this call');
      toast.error(m.title, { description: m.detail, toasterId: SHEET_TOASTER });
    }
    await refreshRef.current();
    touchRef.current();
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
    consentAsk,
    onConsentAnswer,
    onDeletePerson,
    onCancelFollowUp,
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
  };
}
