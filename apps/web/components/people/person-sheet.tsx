'use client';

/**
 * One person, opened from the People page, a search result or a link (/people/[id]): the same
 * CandidateDetailSheet the job's board opens, a side sheet on a desktop and the whole screen on a
 * phone. It loads the person, their job and their row itself, so it works from a link with nothing
 * else on the page loaded.
 */

import { useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CandidateDetailSheet } from '@/components/candidates/CandidateDetailSheet';
import { saveDecisions } from '@/components/candidates/save-decisions';
import { defaultSheetTab, usePersonPanel } from '@/components/candidates/use-person-panel';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { SkeletonRows } from '@/components/ui/skeleton';
import {
  ApiClientError,
  getCandidate,
  getJob,
  getJobCandidate,
  type Job,
  type JobCandidateAssignment,
} from '@/lib/api';
import { toUserMessage } from '@/lib/errors';
import { hiringPeopleQueryKey, homeQueryKey } from '@/lib/hiring-people';

/** A sheet with a message in it, for a person who is loading or can't be shown. */
function SheetShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="sr-only">One person’s results, call and details.</SheetDescription>
        </SheetHeader>
        <SheetBody>{children}</SheetBody>
      </SheetContent>
    </Sheet>
  );
}

export function PersonSheet({
  candidateId,
  can,
  neighbors,
  onOpenPerson,
  onClose,
  onCloseAutoFocus,
}: {
  candidateId: string;
  can: (permission: string) => boolean;
  /** The people in the list behind the sheet, for Previous and Next. */
  neighbors: readonly string[];
  onOpenPerson: (candidateId: string) => void;
  onClose: () => void;
  /** Runs as the sheet closes, before focus goes back: point it at this person's row. */
  onCloseAutoFocus: (event: Event) => void;
}) {
  const person = useQuery({ queryKey: ['person', candidateId], queryFn: () => getCandidate(candidateId), retry: false });
  const jobId = person.data?.jobId ?? null;
  const job = useQuery({
    queryKey: ['person-job', jobId],
    queryFn: () => getJob(jobId!),
    enabled: jobId !== null,
    retry: false,
  });
  const row = useQuery({
    queryKey: ['person-row', jobId, candidateId],
    queryFn: () => getJobCandidate(jobId!, candidateId),
    enabled: jobId !== null,
    retry: false,
  });

  const failure = person.error ?? job.error ?? row.error;
  if (failure) {
    const missing = failure instanceof ApiClientError && [400, 403, 404, 422].includes(failure.status);
    const message = toUserMessage(failure, 'open this person');
    return (
      <SheetShell title={missing ? 'We couldn’t find this person' : message.title} onClose={onClose}>
        <EmptyState
          title={missing ? 'They may have been removed' : message.title}
          description={
            missing
              ? 'This link may be out of date, or the person belongs to another company.'
              : message.detail
          }
          action={
            <Button variant="secondary" onClick={onClose}>
              Back to People
            </Button>
          }
        />
      </SheetShell>
    );
  }
  if (!job.data || !row.data) {
    return (
      <SheetShell title="Opening this person" onClose={onClose}>
        <SkeletonRows rows={4} />
      </SheetShell>
    );
  }
  return (
    <LoadedPerson
      candidateId={candidateId}
      jobId={jobId!}
      job={job.data}
      row={row.data}
      can={can}
      neighbors={neighbors}
      onOpenPerson={onOpenPerson}
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  );
}

function LoadedPerson({
  candidateId,
  jobId,
  job,
  row,
  can,
  neighbors,
  onOpenPerson,
  onClose,
  onCloseAutoFocus,
}: {
  candidateId: string;
  jobId: string;
  job: Job;
  row: JobCandidateAssignment;
  can: (permission: string) => boolean;
  neighbors: readonly string[];
  onOpenPerson: (candidateId: string) => void;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const queryClient = useQueryClient();
  const rowKey = ['person-row', jobId, candidateId] as const;
  const canScreen = can('calls.initiate') || can('agents.test');

  // The People list and Home's numbers show a decision or a call too.
  const touch = () => {
    void queryClient.invalidateQueries({ queryKey: homeQueryKey });
    void queryClient.invalidateQueries({ queryKey: hiringPeopleQueryKey });
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: rowKey });

  const panel = usePersonPanel({
    jobId,
    job,
    can,
    canScreen,
    candidateId,
    rowOf: () => row,
    applyStatuses: (updates, message, reason, toasterId) =>
      saveDecisions({
        jobId,
        updates,
        message,
        reason,
        toasterId,
        show: (state) => {
          const status = state === 'decided' ? updates[0]!.status : updates[0]!.previous;
          queryClient.setQueryData<JobCandidateAssignment>(rowKey, (prev) => (prev ? { ...prev, status } : prev));
        },
        onSaved: () => {
          touch();
          void panel.refreshStageHistory(candidateId);
        },
        onUndoFailed: () => void refresh(),
      }),
    touch,
    refresh,
    afterDelete: onClose,
  });

  const at = neighbors.indexOf(candidateId);
  function goRelative(delta: number) {
    const next = neighbors[at + delta];
    if (next && !panel.busy) onOpenPerson(next);
  }

  // J and K walk the list, as on a job's board, unless someone is typing or a confirmation is up.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector('[role="alertdialog"]')) return;
      const key = e.key.toLowerCase();
      if (key !== 'j' && key !== 'k') return;
      e.preventDefault();
      goRelative(key === 'j' ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <CandidateDetailSheet
      open
      row={row}
      job={job}
      jobId={jobId}
      {...panel.sheet}
      sheetTab={panel.sheetTab ?? defaultSheetTab(row, canScreen)}
      setSheetTab={panel.setSheetTab}
      selectedVisibleIndex={at}
      visibleCount={neighbors.length}
      goRelativeCandidate={goRelative}
      closeCandidate={onClose}
      callNotice={panel.callNoticeFor(candidateId)}
      liveOutbound={panel.liveOutboundFor(candidateId)}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  );
}
