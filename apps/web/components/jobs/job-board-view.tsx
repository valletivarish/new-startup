'use client';

/**
 * A job's candidates (D2): the job header with its readiness line and the Candidates and
 * Setup tabs, then everyone on the job as one list card. Filter by decision, search, and
 * select to decide in bulk. A row opens the candidate sheet: results, calling, details.
 * Keyboard: J and K move, Enter opens, X selects, Cmd/Ctrl A selects the page.
 */

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleAlert, CircleCheck, Lock, MessageSquareText, SearchX, UsersRound, type LucideIcon } from 'lucide-react';
import { noAnswersYet } from '../../features/readiness/next-action';
import { useJobReadiness } from '../../features/readiness/use-job-readiness';
import { callsAreTestOnly } from '../../features/readiness/model';
import { firstNameOf } from '../home/copy';
import { useTelephony } from '../../features/telephony/use-telephony';
import { AppShell } from '@/components/AppShell';
import { RealCallsOff } from '@/components/calling/real-calls-off';
import { AddPeople, WhereTheyCameFrom } from '@/features/sources';
import { ZOHO_STATUS_KEY } from '@/components/settings/connected-systems';
import { getZohoStatus } from '@/lib/connected-systems';
import { CandidateDetailSheet, type CandidateSheetTab } from '@/components/candidates/CandidateDetailSheet';
import { saveDecisions, type Decision } from '@/components/candidates/save-decisions';
import { defaultSheetTab, usePersonPanel } from '@/components/candidates/use-person-panel';
import {
  decisionDone,
  decisionLabel,
  isStage,
  moveTotals,
  STAGES,
  stageWords,
  type StageTotals,
} from '@/components/candidates/decisions';
import { PersonStateTag } from '@/components/candidates/person-state';
import { getStateMeta } from '@/lib/status-labels';
import { FIT_LANES, isFitLane, LANE_LABEL, laneCount, requirementLines } from '@/components/candidates/fit';
import { FitChips } from '@/components/candidates/fit-chips';
import { JobPageHeader } from '@/components/jobs/job-page-header';
import { DownloadResults } from '@/components/jobs/download-results';
import { UserInitials } from '@/components/shared/user-initials';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/components/ui/cn';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Field, Input, SearchInput, Select } from '@/components/ui/input';
import { ShortcutsDialog } from './shortcuts-dialog';
import { Alert } from '@/components/ui/notice';
import { PageMain } from '@/components/ui/page-header';
import { Segmented } from '@/components/ui/segmented';
import { SkeletonRecord, useHeldLoading } from '@/components/ui/skeleton';
import { ListCell, ListRow, ListRowPrimary, ListRows } from '@/components/ui/strip';
import {
  ApiClientError,
  getJob,
  getJobCandidate,
  listJobCandidates,
  listJobKnowledge,
  me,
  type CandidateStage,
  type FitLane,
  type FitTotals,
  type Job,
  type JobCandidateAssignment,
  type Me,
} from '@/lib/api';
import { loginPathForReturn } from '@/lib/auth-redirect';
import { toUserMessage } from '@/lib/errors';
import { formatPhone } from '@/lib/format';
import { hiringPeopleQueryKey, homeQueryKey } from '@/lib/hiring-people';
import { fromPublicId, toPublicId } from '@/lib/public-id';
import { useOnline } from '@/lib/use-online';
import { useUseCase } from '@/lib/use-cases';
import {
  defaultCallFor,
  defaultStageFor,
  needsTypedConfirm,
  peopleListFilters,
  showFindAndCall,
  showSelectColumn,
  visibleDecisionStages,
  type BoardMode,
  type CallFilter,
  type StageFilter,
} from './people-filters';

const PEOPLE_PAGE_SIZE = 40;

const CALL_FILTERS: { value: CallFilter; label: string }[] = [
  { value: 'all', label: 'Any call status' },
  { value: 'not_called', label: 'Not called yet' },
  { value: 'calling', label: getStateMeta('call', 'calling').label },
  { value: 'completed', label: 'Answered' },
  { value: 'failed', label: getStateMeta('call', 'failed').label },
];

/**
 * The job's people board. `people` is every person on the job; `review` is the same board opened
 * on answered calls, fit lanes first, and "No decision yet" as the decision filter.
 */
export type { BoardMode };

export function JobBoardView({ mode }: { mode: BoardMode }) {
  return (
    <Suspense
      fallback={
        <AppShell profile={null}>
          <PageMain>
            <SkeletonRecord rows={6} />
          </PageMain>
        </AppShell>
      }
    >
      <JobBoardInner mode={mode} />
    </Suspense>
  );
}

/** One line under the job's title: an icon in the state's colour and the words. */
function Readiness({ icon: Icon, tone, children }: { icon: LucideIcon; tone: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-start gap-2">
      {/* One line box tall, so the icon centres on the first line of text. */}
      <span className="flex h-6 shrink-0 items-center">
        <Icon aria-hidden strokeWidth={1.75} className={cn('size-4', tone)} />
      </span>
      <span>{children}</span>
    </span>
  );
}

const INLINE_LINK = 'font-medium text-text underline underline-offset-4 hover:decoration-2';

function JobBoardInner({ mode }: { mode: BoardMode }) {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const online = useOnline();
  const { labels, stages } = useUseCase();
  const jobId = fromPublicId(params.id) ?? params.id;
  const jobPublicId = toPublicId(jobId);
  const { counts, next, readiness: jobReadiness } = useJobReadiness(jobPublicId);
  const basePath = `/jobs/${jobPublicId}/${mode}`;
  // Review opens on answered calls nobody has decided on yet; People on everyone.
  const defaultStage = defaultStageFor(mode);
  const defaultCall = defaultCallFor(mode);
  const selectedCandidateId = fromPublicId(searchParams.get('c'));
  const contactOne = labels.contact.one.toLowerCase();
  const contactMany = labels.contact.many.toLowerCase();
  const people = (n: number) => `${n} ${n === 1 ? contactOne : contactMany}`;

  const [profile, setProfile] = useState<Me | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [assignments, setAssignments] = useState<JobCandidateAssignment[]>([]);
  const [listLoaded, setListLoaded] = useState(false);
  // A person opened by a link who isn't on the loaded page (a big job, or a filter that leaves them out).
  const [extraRow, setExtraRow] = useState<JobCandidateAssignment | null>(null);
  const [listError, setListError] = useState<unknown>(null);
  const [listBusy, setListBusy] = useState(false);
  const [docsPreparing, setDocsPreparing] = useState(false);
  const [listCursor, setListCursor] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [peoplePage, setPeoplePage] = useState(0);
  const [peoplePageCursors, setPeoplePageCursors] = useState<(string | undefined)[]>([undefined]);
  const [nextPeopleCursor, setNextPeopleCursor] = useState<string | null>(null);
  const [pipelineTotals, setPipelineTotals] = useState<StageTotals>({
    all: 0,
    new: 0,
    screening: 0,
    reviewed: 0,
  });
  // null: the backend sent no fit counts, so none are shown.
  const [fitTotals, setFitTotals] = useState<FitTotals | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [callsOffShown, setCallsOffShown] = useState(false);
  const [pendingBulkStatus, setPendingBulkStatus] = useState<CandidateStage | null>(null);
  const [bulkConfirmText, setBulkConfirmText] = useState('');
  const [bulkStageReason, setBulkStageReason] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [peopleQuery, setPeopleQuery] = useState('');
  const [peopleQueryDraft, setPeopleQueryDraft] = useState('');
  const [callFilter, setCallFilter] = useState<CallFilter>(defaultCall);
  const stageParam = searchParams.get('stage');
  const pipelineFilter: StageFilter = isStage(stageParam) ? stageParam : stageParam === 'all' ? 'all' : defaultStage;
  // `lane` is the old deep-link name for `fit`.
  const fitParam = searchParams.get('fit') ?? searchParams.get('lane');
  const fitFilter: FitLane | 'all' = isFitLane(fitParam) ? fitParam : 'all';
  const tabParam = searchParams.get('tab');
  const listRef = useRef<HTMLDivElement>(null);
  const listSeq = useRef(0);
  // Which filters the list on screen was loaded with, and whether to open its first person once it matches.
  const shownFor = useRef('');
  const [openFirstFor, setOpenFirstFor] = useState<'not_called' | 'failed' | null>(null);

  const can = (p: string) => profile?.activeOrganization?.permissions.includes(p) ?? false;
  const canScreen = can('calls.initiate') || can('agents.test');
  const canReadCandidates = can('candidates.read');
  // The company's calling number; whether THIS job can call is the readiness model in the header.
  const telephony = useTelephony({ enabled: canScreen });
  const openOutbound = Boolean(telephony.data?.openOutbound);
  const telephonyFailed = telephony.isError;
  const zoho = useQuery({
    queryKey: ZOHO_STATUS_KEY,
    queryFn: getZohoStatus,
    enabled: can('integrations.read'),
  });

  // Changes made here also change Home's queues and the candidates list.
  const touchElsewhere = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: homeQueryKey });
    void queryClient.invalidateQueries({ queryKey: hiringPeopleQueryKey });
    void queryClient.invalidateQueries({ queryKey: ['source-counts'] });
  }, [queryClient]);

  // The open person: calling, phone number, decision and history, as on the person's own page.
  const panel = usePersonPanel({
    jobId,
    job,
    can,
    canScreen,
    candidateId: selectedCandidateId,
    initialTab: tabParam === 'results' || tabParam === 'screen' || tabParam === 'overview' ? tabParam : null,
    rowOf: (id) => findRow(id),
    applyStatuses: applyCandidateStatuses,
    touch: touchElsewhere,
    refresh: async () => {
      await refreshList();
      if (extraRow) void getJobCandidate(jobId, extraRow.candidateId).then(setExtraRow, () => undefined);
    },
    afterDelete: closeCandidate,
  });
  const { sheetTab, setSheetTab } = panel;

  function setPipelineFilter(key: StageFilter) {
    setUrlFilter('stage', key);
  }

  function setFitFilter(key: FitLane | 'all') {
    setUrlFilter('fit', key);
  }

  // Server-side filter like stage and fit: start again from the first page.
  function changeCallFilter(key: CallFilter) {
    setPeoplePage(0);
    setPeoplePageCursors([undefined]);
    setNextPeopleCursor(null);
    setListCursor(0);
    setSelectedIds(new Set());
    setCallFilter(key);
  }

  function setUrlFilter(param: 'stage' | 'fit', key: string) {
    setPeoplePage(0);
    setPeoplePageCursors([undefined]);
    setNextPeopleCursor(null);
    setListCursor(0);
    setSelectedIds(new Set());
    const q = new URLSearchParams(searchParams.toString());
    if (param === 'fit') q.delete('lane');
    if (key === defaultStage && param === 'stage') q.delete(param);
    else if (key === 'all' && param === 'fit') q.delete(param);
    else q.set(param, key);
    const qs = q.toString();
    router.replace(`${basePath}${qs ? `?${qs}` : ''}`, { scroll: false });
  }


  function openCandidate(candidateId: string, opts?: { tab?: CandidateSheetTab }) {
    setSheetTab(opts?.tab ?? defaultSheetTab(findRow(candidateId), canScreen));
    const q = new URLSearchParams(searchParams.toString());
    q.set('c', toPublicId(candidateId));
    // The tab is state from here on; a stale ?tab= would override the next candidate's.
    q.delete('tab');
    router.replace(`${basePath}?${q.toString()}`, { scroll: false });
  }

  // The Next line's button on this tab: the people it counts, and the first of them opened to call.
  // Those are the people nobody has decided on yet (the Next line counts no one else).
  function openFirstWhoNeedCalling(call: 'not_called' | 'failed') {
    if (pipelineFilter !== 'new') setUrlFilter('stage', 'new');
    if (callFilter !== call) changeCallFilter(call);
    setOpenFirstFor(call);
  }

  // Opens once the list on screen is the one asked for, so a half-changed filter never picks the person.
  useEffect(() => {
    if (!openFirstFor || listBusy || !listLoaded) return;
    if (shownFor.current !== `new|${fitFilter}|${openFirstFor}|${peopleQuery}`) return;
    setOpenFirstFor(null);
    const first = assignments[0];
    if (first) openCandidate(first.candidateId, { tab: defaultSheetTab(first, canScreen) });
  }, [openFirstFor, listBusy, listLoaded, assignments]);

  function closeCandidate() {
    const q = new URLSearchParams(searchParams.toString());
    q.delete('c');
    q.delete('tab');
    const qs = q.toString();
    router.replace(`${basePath}${qs ? `?${qs}` : ''}`, { scroll: false });
  }

  // The server applies every filter, so a page is what it says.
  const pagedAssignments = assignments;

  useEffect(() => {
    setListCursor((c) => Math.min(c, Math.max(0, pagedAssignments.length - 1)));
  }, [pagedAssignments.length]);

  // A new page starts at its first row, not wherever the buttons below the last one left the view.
  function showTopOfList() {
    listRef.current?.scrollIntoView({ block: 'start' });
  }

  const selectedVisibleIndex = useMemo(() => {
    if (!selectedCandidateId) return -1;
    return pagedAssignments.findIndex((a) => a.candidateId === selectedCandidateId);
  }, [pagedAssignments, selectedCandidateId]);

  function goRelativeCandidate(delta: number) {
    if (pagedAssignments.length === 0 || panel.busy) return;
    const from = selectedVisibleIndex >= 0 ? selectedVisibleIndex : listCursor;
    const nextIdx = Math.min(Math.max(from + delta, 0), pagedAssignments.length - 1);
    const next = pagedAssignments[nextIdx];
    if (next) {
      setListCursor(nextIdx);
      openCandidate(next.candidateId);
    }
  }

  function toggleSelected(candidateId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(candidateId)) next.delete(candidateId);
      else next.add(candidateId);
      return next;
    });
  }

  const rowTitles = () => Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-strip-open]') ?? []);

  function focusRow(index: number) {
    const el = rowTitles()[index];
    if (!el) return;
    el.focus();
    setListCursor(index);
  }

  // No dependency list: the handler always reads this render's rows, selection and sheet.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      const key = e.key.toLowerCase();
      if (e.key === '?' && !e.metaKey && !e.ctrlKey && !document.querySelector('[role="dialog"], [role="alertdialog"]')) {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      if (selectedCandidateId) {
        // The sheet is open: J and K walk the list, unless a confirmation is up.
        if (document.querySelector('[role="alertdialog"]')) return;
        if (key === 'j' || key === 'k') {
          e.preventDefault();
          goRelativeCandidate(key === 'j' ? 1 : -1);
        }
        return;
      }
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (pagedAssignments.length === 0) return;
      const inList = Boolean(target && listRef.current?.contains(target));
      if ((e.metaKey || e.ctrlKey) && key === 'a') {
        e.preventDefault();
        setSelectedIds(new Set(pagedAssignments.map((a) => a.candidateId)));
        return;
      }
      if (e.metaKey || e.ctrlKey) return;
      if (key === 'x' && inList) {
        const row = pagedAssignments[listCursor];
        if (row) {
          e.preventDefault();
          toggleSelected(row.candidateId);
        }
        return;
      }
      if (key === 'escape' && selectedIds.size > 0) {
        e.preventDefault();
        setSelectedIds(new Set());
        return;
      }
      const down = key === 'j' || (inList && key === 'arrowdown');
      const up = key === 'k' || (inList && key === 'arrowup');
      if (!down && !up) return;
      e.preventDefault();
      const titles = rowTitles();
      const at = titles.findIndex((el) => el === document.activeElement);
      if (at < 0) {
        focusRow(Math.min(listCursor, titles.length - 1));
        return;
      }
      focusRow(Math.min(Math.max(at + (down ? 1 : -1), 0), titles.length - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const reloadJobKnowledge = useCallback(async () => {
    try {
      const { sources } = await listJobKnowledge(jobId);
      setDocsPreparing(sources.reduce((n, s) => n + s.pendingDocs, 0) > 0);
    } catch {
      setDocsPreparing(false);
    }
  }, [jobId]);

  const loadJob = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const p = await me();
      setProfile(p);
      const j = await getJob(jobId);
      setJob(j);
      void reloadJobKnowledge();
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 401) {
        router.push(loginPathForReturn());
        return;
      }
      setLoadError(e);
    } finally {
      setLoading(false);
    }
  }, [jobId, router, reloadJobKnowledge]);

  useEffect(() => {
    void loadJob();
  }, [loadJob]);

  const fetchPeoplePage = useCallback(
    async (cursor?: string) => {
      // Only the latest request lands, so a slow answer for an old filter never wins.
      const seq = ++listSeq.current;
      const res = await listJobCandidates(jobId, {
        limit: PEOPLE_PAGE_SIZE,
        cursor,
        ...peopleListFilters({
          stage: pipelineFilter,
          fit: fitFilter,
          call: callFilter,
          q: peopleQuery,
        }),
      });
      if (seq !== listSeq.current) return;
      setAssignments(res.candidates);
      setPipelineTotals(res.totals);
      setFitTotals(res.fitTotals ?? null);
      setNextPeopleCursor(res.nextCursor);
      shownFor.current = `${pipelineFilter}|${fitFilter}|${callFilter}|${peopleQuery}`;
    },
    [jobId, pipelineFilter, fitFilter, callFilter, peopleQuery],
  );

  const loadList = useCallback(
    async (cursor?: string) => {
      setListBusy(true);
      try {
        await fetchPeoplePage(cursor);
        setListError(null);
      } catch (e) {
        setListError(e);
      } finally {
        setListBusy(false);
        setListLoaded(true);
      }
    },
    [fetchPeoplePage],
  );

  const jobReady = job !== null;
  // The first page, and again whenever the decision filter or the search changes.
  useEffect(() => {
    if (!canReadCandidates || !jobReady) return;
    void loadList(undefined);
  }, [canReadCandidates, jobReady, loadList]);

  const findRow = (id: string) =>
    assignments.find((a) => a.candidateId === id) ?? (extraRow?.candidateId === id ? extraRow : undefined);

  const refreshList = () => {
    void queryClient.invalidateQueries({ queryKey: ['job-funnel'] });
    return loadList(peoplePageCursors[peoplePage]);
  };

  useEffect(() => {
    const handle = window.setTimeout(() => {
      const next = peopleQueryDraft.trim();
      if (next === peopleQuery) return;
      setPeopleQuery(next);
      setPeoplePage(0);
      setPeoplePageCursors([undefined]);
      setNextPeopleCursor(null);
      setListCursor(0);
      setSelectedIds(new Set());
    }, 280);
    return () => window.clearTimeout(handle);
  }, [peopleQueryDraft, peopleQuery]);

  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab === 'results' || tab === 'screen' || tab === 'overview') setSheetTab(tab);
  }, [searchParams, selectedCandidateId]);

  useEffect(() => {
    if (!docsPreparing) return;
    const id = window.setInterval(() => void reloadJobKnowledge(), 3000);
    return () => window.clearInterval(id);
  }, [docsPreparing, reloadJobKnowledge]);

  /** Saves decisions with an Undo toast. False when they didn't save (the rows go back). */
  async function applyCandidateStatuses(
    updates: Decision[],
    message: string,
    reason?: string,
    toasterId?: string,
  ): Promise<boolean> {
    if (updates.length === 0) return true;
    const moves = updates.map((u) => ({ from: u.previous, to: u.status }));
    const back = updates.map((u) => ({ from: u.status, to: u.previous }));
    const touchesOpen = Boolean(selectedCandidateId && updates.some((u) => u.candidateId === selectedCandidateId));
    return saveDecisions({
      jobId,
      updates,
      message,
      reason,
      toasterId,
      show: (state) => {
        const decided = state === 'decided';
        const statuses = updates.map((u) => ({ candidateId: u.candidateId, status: decided ? u.status : u.previous }));
        const apply = (row: JobCandidateAssignment) => {
          const hit = statuses.find((u) => u.candidateId === row.candidateId);
          return hit ? { ...row, status: hit.status } : row;
        };
        setAssignments((prev) => prev.map(apply));
        setExtraRow((prev) => (prev ? apply(prev) : prev));
        setPipelineTotals((t) => moveTotals(t, decided ? moves : back));
      },
      onSaved: () => {
        touchElsewhere();
        if (touchesOpen && selectedCandidateId) void panel.refreshStageHistory(selectedCandidateId);
      },
      onUndoFailed: () => void refreshList(),
    });
  }

  async function bulkStatus(status: CandidateStage) {
    if (!can('jobs.update') || bulkBusy) return;
    const updates = [...selectedIds].flatMap((candidateId): Decision[] => {
      const row = assignments.find((a) => a.candidateId === candidateId);
      if (!row || !isStage(row.status) || row.status === status) return [];
      return [
        {
          candidateId,
          status,
          previous: row.status,
          name: row.candidate.fullName,
        },
      ];
    });
    if (updates.length === 0) {
      setSelectedIds(new Set());
      setPendingBulkStatus(null);
      return;
    }
    setBulkBusy(true);
    try {
      const who = updates.length === 1 ? (updates[0]?.name ?? people(1)) : people(updates.length);
      if (await applyCandidateStatuses(updates, decisionDone(status, who), bulkStageReason)) {
        setSelectedIds(new Set());
        setPendingBulkStatus(null);
        setBulkConfirmText('');
        setBulkStageReason('');
      }
    } finally {
      setBulkBusy(false);
    }
  }

  function requestBulkStatus(status: CandidateStage) {
    if (needsTypedConfirm(selectedIds.size)) {
      setPendingBulkStatus(status);
      setBulkConfirmText('');
      return;
    }
    void bulkStatus(status);
  }

  // A linked person who isn't on this page: ask for them directly.
  useEffect(() => {
    if (!selectedCandidateId || !listLoaded || !jobReady) return;
    if (assignments.some((a) => a.candidateId === selectedCandidateId) || extraRow?.candidateId === selectedCandidateId) return;
    let cancelled = false;
    getJobCandidate(jobId, selectedCandidateId).then(
      (row) => !cancelled && setExtraRow(row),
      () => {
        if (cancelled) return;
        toast.error('We couldn’t find that person on this job', { description: 'They may have been removed.' });
        closeCandidate();
      },
    );
    return () => {
      cancelled = true;
    };
    // closeCandidate only reads the URL; the person and the loaded page are what matter.
  }, [selectedCandidateId, listLoaded, jobReady, assignments, extraRow, jobId]);

  // The open row, and the last one while the sheet slides away.
  const openRow = selectedCandidateId ? (findRow(selectedCandidateId) ?? null) : null;
  const [sheetRow, setSheetRow] = useState<JobCandidateAssignment | null>(null);
  useEffect(() => {
    if (openRow) setSheetRow(openRow);
  }, [openRow]);
  const shownRow = openRow ?? sheetRow;

  const ready = Boolean(profile && job && (listLoaded || !canReadCandidates));
  const showSkeleton = useHeldLoading(!ready && !loadError);

  if (showSkeleton || !profile || !job) {
    if (loadError && !showSkeleton) {
      const status = loadError instanceof ApiClientError ? loadError.status : 0;
      const m = toUserMessage(loadError, `load this ${labels.workItem.one.toLowerCase()}`);
      const retry = status === 403 || status === 404 ? undefined : () => void loadJob();
      // The whole page: the error names it (h1). Retry when it may help; the way out is the list.
      const back = (
        <Button asChild variant={retry ? 'tertiary' : 'secondary'}>
          <Link href="/jobs">Back to {labels.workItem.many.toLowerCase()}</Link>
        </Button>
      );
      return (
        <AppShell profile={profile}>
          <PageMain>
            {!online ? (
              <ErrorState
                variant="offline"
                headingLevel={1}
                onRetry={() => void loadJob()}
                retrying={loading}
                action={back}
              />
            ) : (
              <ErrorState
                headingLevel={1}
                title={m.title}
                cause={m.detail}
                supportRef={m.supportRef}
                onRetry={retry}
                retrying={loading}
                action={back}
              />
            )}
          </PageMain>
        </AppShell>
      );
    }
    return (
      <AppShell profile={profile}>
        <PageMain>
          <SkeletonRecord rows={6} />
        </PageMain>
      </AppShell>
    );
  }

  const questions = job.screeningQuestions?.length ?? 0;
  const asks =
    questions > 0
      ? `Every call asks your ${questions} must-ask ${questions === 1 ? 'question' : 'questions'}.`
      : 'Add must-ask questions in Set up, so every call covers them.';

  let readiness: ReactNode;
  if (!canScreen) {
    readiness = (
      <Readiness icon={CircleCheck} tone="text-status-success-text">
        This job is ready for calls.
      </Readiness>
    );
  } else if (telephonyFailed) {
    readiness = (
      <Readiness icon={CircleAlert} tone="text-status-warning-text">
        Couldn’t check whether phone calls are connected. Reload the page to check again.
      </Readiness>
    );
  } else if (!openOutbound || callsAreTestOnly(jobReadiness)) {
    // The header says once that real calls are off, so no second line here.
    readiness = null;
  } else {
    readiness = (
      <Readiness icon={CircleCheck} tone="text-status-success-text">
        Ready to call. {asks}
      </Readiness>
    );
  }

  const canCreate = can('candidates.create');
  const pii = can('candidates.read_pii');
  const filtered =
    Boolean(peopleQuery.trim()) || callFilter !== defaultCall || pipelineFilter !== defaultStage || fitFilter !== 'all';
  const hasRequirements = requirementLines(job.requirements).length > 0;
  // The Fit column appears once someone on this page has answers to judge; before that it's an empty column.
  const showFit = hasRequirements && pagedAssignments.some((r) => r.fit);
  // Phones and tablets: the call status and the fit lanes share one select, so no extra row.
  const callOrFit = fitFilter !== 'all' ? `fit:${fitFilter}` : callFilter;
  const fitOptions = [
    {
      value: 'all' as const,
      label: 'Any fit',
      count: listError ? null : laneCount(fitTotals, 'all'),
    },
    ...FIT_LANES.map((lane) => ({
      value: lane,
      label: LANE_LABEL[lane],
      count: listError ? null : laneCount(fitTotals, lane),
    })),
  ];
  const nobodyYet = pipelineTotals.all === 0 && !filtered;
  // Someone has been decided on and no one is waiting: Review has nothing left to show. Not the same as nobody being called.
  const decidedAll = pipelineTotals.reviewed + (pipelineTotals.declined ?? 0) > 0;
  const calledNobody = Boolean(counts && counts.total > 0 && counts.notCalled === counts.total);
  const stageTotal = pipelineFilter === 'all' ? pipelineTotals.all : (pipelineTotals[pipelineFilter] ?? 0);
  const checkedHere = pagedAssignments.filter((a) => selectedIds.has(a.candidateId)).length;
  // Only what helps with this many people: options with nobody in them, and search on a short list, are noise.
  const decisionStages = visibleDecisionStages(STAGES, listError ? null : pipelineTotals, pipelineFilter);
  const showDecision = decisionStages.length > 0;
  const showFind = showFindAndCall(
    pipelineTotals.all,
    Boolean(peopleQuery.trim()) || Boolean(peopleQueryDraft.trim()) || callFilter !== defaultCall,
  );
  // Sorting by fit is what Review is for; People shows it only while a fit filter is in use.
  const showFitFilter = hasRequirements && (mode === 'review' || fitFilter !== 'all');
  const selectable = showSelectColumn(pagedAssignments.length);

  // The one Add people, always in the header so its window survives the page changing around it.
  // Filled only when adding IS the next step (an empty People tab); otherwise the Next button is the primary.
  // And only then: another step's button in the Next line stays the page's one filled button.
  const addIsNext =
    mode === 'people' &&
    nobodyYet &&
    canReadCandidates &&
    !listError &&
    (!next || next.href === `/jobs/${jobPublicId}/people`);
  const addActions = (
    <AddPeople
      variant={addIsNext ? 'primary' : 'secondary'}
      ctx={{ can, zohoConnected: zoho.data?.connection != null }}
      jobId={jobId}
      jobPublicId={jobPublicId}
      jobTitle={job.title}
      onDone={() => {
        touchElsewhere();
        void refreshList();
      }}
    />
  );

  // On People the Next line can be done right here; on Review it is the page itself.
  const nextHere =
    mode === 'people' && canScreen && canReadCandidates && !listError && next?.href === `/jobs/${jobPublicId}/people`
      ? next.label === 'Start calling' || next.label === 'Hear a practice call'
        ? {
            // Real calls off: say what does happen, with the first person who has not been called.
            label: next.label === 'Hear a practice call' ? `Practise with ${firstNameOf(assignments.find((a) => !a.callStatus || a.callStatus === 'not_called')?.candidate.fullName ?? '') || 'a candidate'}` : next.label,
            onClick: () => openFirstWhoNeedCalling('not_called'),
          }
        : next.label.startsWith('Retry')
          ? { label: 'Retry calls', onClick: () => openFirstWhoNeedCalling('failed') }
          : undefined
      : undefined;

  function clearFilters() {
    setPeopleQueryDraft('');
    setPeopleQuery('');
    changeCallFilter(defaultCall);
    if (pipelineFilter !== defaultStage || fitFilter !== 'all') {
      const q = new URLSearchParams(searchParams.toString());
      q.delete('stage');
      q.delete('fit');
      q.delete('lane');
      const qs = q.toString();
      router.replace(`${basePath}${qs ? `?${qs}` : ''}`, { scroll: false });
    }
  }

  return (
    <AppShell profile={profile} breadcrumb={[{ label: labels.workItem.many, href: '/jobs' }, { label: job.title }]}>
      <PageMain className="pb-10">
        <JobPageHeader
          jobId={jobPublicId}
          title={job.title}
          status={job.status}
          current={mode}
          readiness={readiness}
          // An empty job carries these in its empty state: one main action on screen.
          // Download sits before Add people in a fixed slot, so Add people's window survives the first person arriving.
          actions={
            canCreate || (can('candidates.export') && pipelineTotals.all > 0) ? (
              <>
                {can('candidates.export') && pipelineTotals.all > 0 ? (
                  <DownloadResults jobId={jobId} />
                ) : null}
                {canCreate ? addActions : null}
              </>
            ) : undefined
          }
          nextHere={nextHere}
          workItemLabel={labels.workItem.many}
        />

        {docsPreparing ? (
          <Alert kind="info" title="Job description files are still being prepared">
            Calls placed before they’re ready may miss details from them.
          </Alert>
        ) : null}

        {!canReadCandidates ? (
          <div className="rounded-card border border-border bg-canvas">
            <EmptyState
              icon={<Lock />}
              title={`You don’t have access to ${contactMany}`}
              description="Ask an admin of your company to give you access."
            />
          </div>
        ) : mode === 'review' && !listError && noAnswersYet(counts) ? (
          <div className="rounded-card border border-border bg-canvas">
            <EmptyState
              icon={<MessageSquareText />}
              title={decidedAll ? `Nobody is waiting for your decision` : 'No answers yet'}
              description={
                decidedAll
                  ? `Every ${labels.contact.one.toLowerCase()} who was called has a decision. You can change one any time.`
                  : calledNobody
                    ? `No one has been called yet. Hear a practice call from Set up, or add people.`
                    : `${labels.contact.many} show up here after their call.`
              }
              action={
                <Button asChild variant="secondary">
                  <Link href={`/jobs/${jobPublicId}/people`}>{decidedAll ? `See every ${labels.contact.one.toLowerCase()}` : `Go to ${contactMany}`}</Link>
                </Button>
              }
              className="py-16"
            />
          </div>
        ) : nobodyYet && !listError ? (
          <div className="rounded-card border border-border bg-canvas">
            <EmptyState
              icon={<UsersRound />}
              title={`No ${contactMany} on this job yet`}
              description={
                canCreate
                  ? `Use Add people to add them from a spreadsheet, one at a time, or from resumes. HRVoice then asks each one your questions.`
                  : `${labels.contact.many} added to this job show up here.`
              }
              className="py-16"
            />
          </div>
        ) : (
          <section aria-labelledby="board-heading" className="space-y-4">
            <h2 id="board-heading" className="sr-only">
              {labels.contact.many} on this job
            </h2>
            {mode === 'people' ? <WhereTheyCameFrom jobId={jobId} /> : null}
            {showDecision || showFind || showFitFilter ? (
              <div
                className={cn(
                  'flex flex-wrap items-center justify-between gap-3',
                  !showDecision && !showFind && 'lg:hidden',
                )}
              >
                {showDecision ? (
                  <Segmented
                    label="Filter by decision"
                    value={pipelineFilter}
                    onValueChange={setPipelineFilter}
                    // Options with counts won't fit below lg: a native select there.
                    collapseBelow="lg"
                    // Counts only while they are the server's: a failed load shows none, never zeros.
                    options={[
                      {
                        value: 'all',
                        label: 'All',
                        count: listError ? null : pipelineTotals.all,
                      },
                      ...decisionStages.map((stage) => ({
                        value: stage,
                        label: decisionLabel(stage, stages),
                        count: listError ? null : (pipelineTotals[stage] ?? 0),
                      })),
                    ]}
                  />
                ) : null}
                <div
                  className={cn(
                    'flex w-full flex-col gap-3 sm:w-auto sm:flex-row',
                    !showDecision && 'sm:ml-auto',
                    !showFind && 'lg:hidden',
                  )}
                >
                  {showFind ? (
                    <>
                      <SearchInput
                        value={peopleQueryDraft}
                        onChange={(e) => setPeopleQueryDraft(e.target.value)}
                        placeholder="Name or mobile"
                        aria-label={`Find ${contactMany} by name or mobile`}
                        className="sm:w-56"
                      />
                      <Select
                        value={callFilter}
                        onChange={(e) => changeCallFilter(e.target.value as CallFilter)}
                        aria-label="Filter by call"
                        className={cn('sm:w-44', showFitFilter && 'max-lg:hidden')}
                      >
                        {CALL_FILTERS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </Select>
                    </>
                  ) : null}
                  {showFitFilter ? (
                    <Select
                      value={callOrFit}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v.startsWith('fit:')) {
                          changeCallFilter('all');
                          setFitFilter(v.slice(4) as FitLane);
                        } else {
                          changeCallFilter(v as CallFilter);
                          if (fitFilter !== 'all') setFitFilter('all');
                        }
                      }}
                      aria-label={showFind ? 'Filter by call or fit' : 'Filter by fit'}
                      className="sm:w-48 lg:hidden"
                    >
                      {showFind ? (
                        CALL_FILTERS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))
                      ) : (
                        // The call filter is hidden on a short list: this keeps its value and clears the fit.
                        <option value={callFilter}>Any fit</option>
                      )}
                      <optgroup label="Fit with requirements">
                        {fitOptions.slice(1).map((o) => (
                          <option key={o.value} value={`fit:${o.value}`}>
                            {o.count != null ? `${o.label} · ${o.count}` : o.label}
                          </option>
                        ))}
                      </optgroup>
                    </Select>
                  ) : null}
                </div>
              </div>
            ) : null}

            {showFitFilter ? (
              <div className="max-lg:hidden">
                <Segmented
                  label="Filter by fit with requirements"
                  value={fitFilter}
                  onValueChange={setFitFilter}
                  options={fitOptions}
                />
              </div>
            ) : null}

            {mode === 'review' && !hasRequirements ? (
              <p className="m-0 text-meta text-text-3">
                <Link href={`/jobs/${jobPublicId}/setup#requirements`} className={INLINE_LINK}>
                  Tell us what the job needs
                </Link>{' '}
                and HRVoice will mark each candidate Meets all, Needs a look or Doesn’t meet after the call.
              </p>
            ) : null}

            {listError ? (
              <div className="rounded-card border border-border bg-canvas">
                {!online ? (
                  <ErrorState variant="offline" headingLevel={3} onRetry={() => void refreshList()} retrying={listBusy} />
                ) : (
                  (() => {
                    const m = toUserMessage(listError, `load the ${contactMany}`);
                    return (
                      <ErrorState
                        headingLevel={3}
                        title={m.title}
                        cause={m.detail}
                        supportRef={m.supportRef}
                        onRetry={() => void refreshList()}
                        retrying={listBusy}
                      />
                    );
                  })()
                )}
              </div>
            ) : pagedAssignments.length === 0 ? (
              <div className="rounded-card border border-border bg-canvas">
                <EmptyState
                  headingLevel={3}
                  icon={<SearchX />}
                  title={
                    peopleQuery.trim()
                      ? `No one matches “${peopleQuery.trim()}”`
                      : callFilter !== 'all'
                        ? 'No one matches this call status'
                        : fitFilter !== 'all'
                          ? `No one in ${LANE_LABEL[fitFilter]}`
                          : pipelineFilter !== 'all'
                            ? stageWords(pipelineFilter).nobody
                            : `No ${contactMany} here`
                  }
                  description={
                    peopleQuery.trim()
                      ? 'Search looks at names and mobile numbers.'
                      : 'Try another filter, or show everyone.'
                  }
                  action={
                    <Button type="button" variant="secondary" onClick={clearFilters}>
                      Show everyone
                    </Button>
                  }
                />
              </div>
            ) : (
              <div
                ref={listRef}
                className="scroll-mt-20"
                data-reveal-check={selectable ? '' : undefined}
                data-selecting={selectedIds.size > 0 ? '' : undefined}
                onFocus={(e) => {
                  const i = rowTitles().indexOf(e.target as HTMLElement);
                  if (i >= 0) setListCursor(i);
                }}
              >
                <ListRows
                  aria-label={`${labels.contact.many} on ${job.title}`}
                  aria-busy={listBusy || undefined}
                  // Compact: name, fit, mobile and status sit together; the spare width is on the right.
                  columns={`${selectable ? 'auto ' : ''}minmax(9rem,17rem)${hasRequirements ? ' minmax(7rem,1fr)' : ''}${pii ? ' auto' : ''} auto${hasRequirements ? '' : ' minmax(0,1fr)'}`}
                  header={
                    <>
                      {selectable ? (
                        <span data-strip-check="head" className="flex items-center">
                          <Checkbox
                            className="-ml-2 -mr-2"
                          aria-label="Select everyone on this page"
                            checked={checkedHere > 0 && checkedHere === pagedAssignments.length}
                            indeterminate={checkedHere > 0 && checkedHere < pagedAssignments.length}
                            onChange={(e) =>
                              setSelectedIds(
                                e.target.checked ? new Set(pagedAssignments.map((a) => a.candidateId)) : new Set(),
                              )
                            }
                          />
                        </span>
                      ) : null}
                      <span>Name</span>
                      {showFit ? <span>Fit</span> : null}
                      {pii ? <span>Mobile</span> : null}
                      <span>Status</span>
                    </>
                  }
                >
                  {pagedAssignments.map((row) => (
                    <ListRow
                      key={row.id}
                      selected={row.candidateId === selectedCandidateId}
                      checkbox={
                        selectable ? (
                          <Checkbox
                            className="-ml-2 -mr-2"
                            aria-label={`Select ${row.candidate.fullName}`}
                            checked={selectedIds.has(row.candidateId)}
                            onChange={() => toggleSelected(row.candidateId)}
                          />
                        ) : undefined
                      }
                    >
                      <ListRowPrimary
                        avatar={<UserInitials name={row.candidate.fullName} />}
                        title={row.candidate.fullName}
                        onOpen={() => openCandidate(row.candidateId)}
                      />
                      {showFit ? (
                        <ListCell>
                          {/* No fit yet means no chip: nothing to say until there are answers. */}
                          {row.fit ? <FitChips fit={row.fit} /> : null}
                        </ListCell>
                      ) : null}
                      {pii ? (
                        <ListCell className="min-w-[7.5rem] whitespace-nowrap tabular-nums max-md:hidden">
                          {row.candidate.phone?.trim() ? (
                            formatPhone(row.candidate.phone)
                          ) : (
                            <span className="text-text-3">Not added</span>
                          )}
                        </ListCell>
                      ) : null}
                      <ListCell kind="tag">
                        <PersonStateTag stage={row.status} callStatus={row.callStatus} failureReason={row.failureReason} followUp={row.followUp} notReached={row.notReached} />
                      </ListCell>
                    </ListRow>
                  ))}
                </ListRows>
              </div>
            )}

            {!listError && pagedAssignments.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                {peoplePage > 0 || nextPeopleCursor ? (
                  <div className="ml-auto flex items-center gap-3">
                    <p className="m-0 text-meta tabular-nums text-text-3">
                      Page {peoplePage + 1} of {Math.max(peoplePage + 1, Math.ceil(stageTotal / PEOPLE_PAGE_SIZE))} · {people(stageTotal)}
                    </p>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={peoplePage <= 0 || listBusy}
                      onClick={() => {
                        const prevPage = peoplePage - 1;
                        setPeoplePage(prevPage);
                        setListCursor(0);
                        void loadList(peoplePageCursors[prevPage]);
                        showTopOfList();
                      }}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={!nextPeopleCursor || listBusy}
                      onClick={() => {
                        if (!nextPeopleCursor) return;
                        const nextPage = peoplePage + 1;
                        setPeoplePageCursors((prev) => {
                          const copy = prev.slice(0, peoplePage + 1);
                          copy[nextPage] = nextPeopleCursor;
                          return copy;
                        });
                        setPeoplePage(nextPage);
                        setListCursor(0);
                        void loadList(nextPeopleCursor);
                        showTopOfList();
                      }}
                    >
                      Next
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {selectedIds.size > 0 && can('jobs.update') ? (
              <div
                role="region"
                aria-label={`${labels.contact.many} you selected`}
                className="sticky bottom-4 z-20 flex flex-col gap-3 rounded-card border border-border bg-canvas p-3 shadow-float lg:flex-row lg:flex-wrap lg:items-center"
              >
                <div className="flex items-center justify-between gap-2 pl-1 lg:justify-start">
                  <p className="m-0 text-label font-medium tabular-nums text-text" aria-live="polite">
                    {selectedIds.size} selected
                  </p>
                  <Button type="button" variant="tertiary" size="sm" onClick={() => setSelectedIds(new Set())}>
                    Clear
                  </Button>
                </div>
                <Input
                  value={bulkStageReason}
                  onChange={(e) => setBulkStageReason(e.target.value)}
                  placeholder="Reason (optional)"
                  aria-label="Reason for this change (optional)"
                  maxLength={500}
                  className="h-9 lg:w-auto lg:min-w-0 lg:flex-1 [@media(pointer:coarse)]:h-11"
                />
                <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-end">
                  <Button
                    type="button"
                    variant="tertiary"
                    size="sm"
                    disabled={bulkBusy}
                    onClick={() => requestBulkStatus('new')}
                  >
                    Clear decision
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={bulkBusy}
                    onClick={() => requestBulkStatus('declined')}
                  >
                    Not selected
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={bulkBusy}
                    onClick={() => requestBulkStatus('screening')}
                  >
                    Put on hold
                  </Button>
                  <Button type="button" size="sm" loading={bulkBusy} onClick={() => requestBulkStatus('reviewed')}>
                    Shortlist
                  </Button>
                  {/* While real calls are off, the way to call them says why it cannot yet. */}
                  {!openOutbound ? (
                    <Button type="button" variant="secondary" size="sm" onClick={() => setCallsOffShown((v) => !v)}>
                      Call these people
                    </Button>
                  ) : null}
                </div>
                {callsOffShown && !openOutbound ? <RealCallsOff className="lg:basis-full" /> : null}
              </div>
            ) : null}
          </section>
        )}

        <Dialog
          open={pendingBulkStatus != null}
          onOpenChange={(open) => {
            if (!open && !bulkBusy) {
              setPendingBulkStatus(null);
              setBulkConfirmText('');
            }
          }}
        >
          <DialogContent hideClose={bulkBusy} className="w-[min(28rem,calc(100vw-2rem))]">
            {pendingBulkStatus ? (
              <>
                <DialogHeader>
                  <DialogTitle>Update {people(selectedIds.size)} at once?</DialogTitle>
                  <DialogDescription>
                    Each one shows as {decisionLabel(pendingBulkStatus, stages)}. You can undo it right after.
                  </DialogDescription>
                </DialogHeader>
                <Field label={`Type “${stageWords(pendingBulkStatus).confirmPhrase}” to confirm`}>
                  <Input value={bulkConfirmText} onChange={(e) => setBulkConfirmText(e.target.value)} autoFocus />
                </Field>
                <DialogFooter>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={bulkBusy}
                    onClick={() => {
                      setPendingBulkStatus(null);
                      setBulkConfirmText('');
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    loading={bulkBusy}
                    disabled={bulkConfirmText.trim().toLowerCase() !== stageWords(pendingBulkStatus).confirmPhrase}
                    onClick={() => void bulkStatus(pendingBulkStatus)}
                  >
                    Update {people(selectedIds.size)}
                  </Button>
                </DialogFooter>
              </>
            ) : null}
          </DialogContent>
        </Dialog>

        <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />

        {shownRow ? (
          <CandidateDetailSheet
            open={Boolean(openRow)}
            row={shownRow}
            job={job}
            jobId={jobId}
            {...panel.sheet}
            sheetTab={sheetTab ?? defaultSheetTab(shownRow, canScreen)}
            setSheetTab={setSheetTab}
            selectedVisibleIndex={selectedVisibleIndex}
            visibleCount={pagedAssignments.length}
            goRelativeCandidate={goRelativeCandidate}
            closeCandidate={closeCandidate}
            callNotice={panel.callNoticeFor(shownRow.candidateId)}
            liveOutbound={panel.liveOutboundFor(shownRow.candidateId)}
            onCloseAutoFocus={(event) => {
              // Back to this candidate's row, wherever J and K left the sheet.
              const i = pagedAssignments.findIndex((a) => a.candidateId === shownRow.candidateId);
              const el = rowTitles()[i];
              if (!el) return;
              event.preventDefault();
              el.focus();
              setListCursor(i);
            }}
          />
        ) : null}
      </PageMain>
    </AppShell>
  );
}
