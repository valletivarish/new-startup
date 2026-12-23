'use client';

import { toast } from 'sonner';
import { useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import Link from 'next/link';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, ChevronUp, MonitorSmartphone, PhoneOutgoing } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { IconTile } from '@/components/ui/empty-state';
import { IconButton } from '@/components/ui/icon-button';
import { Field, Input } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { Alert } from '@/components/ui/notice';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { StageTag, StatusTag } from '@/components/ui/state-tag';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { firstNameOf } from '@/components/home/copy';
import { LiveCallCard } from '@/components/shared/live-call-card';
import { UserInitials } from '@/components/shared/user-initials';
import { PhoneField } from '@/components/PhoneField';
import { BrowserCallPanel } from '@/components/candidates/browser-call-panel';
import type { CandidateStage, CandidateStageHistoryEvent, Job, JobCandidateAssignment } from '@/lib/api';
import { useQuery } from '@tanstack/react-query';
import { jobReadinessQueryKey } from '@/features/readiness/use-job-readiness';
import { RealCallsOff } from '@/components/calling/real-calls-off';
import { callBlock } from '@/features/readiness/call-block';
import { sourceTag } from '@/features/sources';
import { getCallCheck, getJobReadiness } from '@/lib/api';
import { formatPhone, formatPhoneMasked, formatWhen } from '@/lib/format';
import { messageText, toUserMessage } from '@/lib/errors';
import { toPublicId } from '@/lib/public-id';
import { useUseCase } from '@/lib/use-cases';
import { MENU } from '@/components/layout/app-shell/parts';
import { decisionLabel, noConnectReason } from './decisions';
import { FollowUpNotice } from './FollowUpNotice';
import { ExportPerson } from './export-person';
import { NOT_REACHED_SENTENCE } from '@/lib/follow-up';
import { ReviewPanel } from './ReviewPanel';
import { autoAdvanceNote } from './fit';

export type CandidateSheetTab = 'overview' | 'screen' | 'results';

/** A phone call placed from this page, as the last poll saw it. */
export type CandidateLiveOutbound = {
  voiceSessionId: string;
  agentId: string;
  status: string;
  startedAt?: string | null;
  failureReason?: string | null;
};

export type CandidateDetailSheetProps = {
  open: boolean;
  row: JobCandidateAssignment;
  job: Job;
  jobId: string;
  sheetTab: CandidateSheetTab;
  setSheetTab: (tab: CandidateSheetTab) => void;
  can: (permission: string) => boolean;
  canScreen: boolean;
  selectedVisibleIndex: number;
  visibleCount: number;
  goRelativeCandidate: (delta: number) => void;
  closeCandidate: () => void;
  sheetStageReason: string;
  setSheetStageReason: (value: string) => void;
  onAssignmentStatusChange: (candidateId: string, status: CandidateStage) => void | Promise<void>;
  stageHistory: CandidateStageHistoryEvent[];
  stageHistoryLoading: boolean;
  phoneDrafts: Record<string, string>;
  setPhoneDrafts: Dispatch<SetStateAction<Record<string, string>>>;
  savingPhoneId: string | null;
  onSavePhone: (candidateId: string) => void | Promise<void>;
  callNotice: { kind: 'ok' | 'err'; text: string } | undefined;
  callingCandidateId: string | null;
  liveOutbound: CandidateLiveOutbound | undefined;
  onOutbound: (candidateId: string) => void | Promise<void>;
  /** The person whose call the API held back for want of consent, and what to ask; or null. */
  consentAsk: { id: string; title: string; body: string } | null;
  onConsentAnswer: (candidateId: string, agreed: boolean) => void | Promise<void>;
  /** Deletes the person and everything kept about them. */
  onDeletePerson: (candidateId: string) => Promise<void>;
  /** Cancel the call HRVoice has planned to this person. */
  onCancelFollowUp: (candidateId: string) => void | Promise<void>;
  outboundPhone: boolean;
  screenCandidate: { id: string; fullName: string } | null;
  setScreenCandidate: (value: { id: string; fullName: string } | null) => void;
  /** Runs as the sheet closes, before focus goes back: point focus at this candidate's row. */
  onCloseAutoFocus?: (event: Event) => void;
};

// A link-look button inside a sentence: as tall as the text around it.
const INLINE = 'h-auto p-0 align-baseline [@media(pointer:coarse)]:h-auto';

/**
 * One candidate, opened from the board: their call results first (summary, answers,
 * transcript, recording), then calling, then their details and decision history. The
 * decision buttons stay in the footer on every tab, except after a call that never connected:
 * then the footer says why and offers another try, with the decisions one step away.
 */
export function CandidateDetailSheet({
  open,
  row,
  job,
  jobId,
  sheetTab,
  setSheetTab,
  can,
  canScreen,
  selectedVisibleIndex,
  visibleCount,
  goRelativeCandidate,
  closeCandidate,
  sheetStageReason,
  setSheetStageReason,
  onAssignmentStatusChange,
  stageHistory,
  stageHistoryLoading,
  phoneDrafts,
  setPhoneDrafts,
  savingPhoneId,
  onSavePhone,
  callNotice,
  callingCandidateId,
  liveOutbound,
  onOutbound,
  consentAsk,
  onConsentAnswer,
  onDeletePerson,
  onCancelFollowUp,
  outboundPhone,
  screenCandidate,
  setScreenCandidate,
  onCloseAutoFocus,
}: CandidateDetailSheetProps) {
  const { stages } = useUseCase();
  const [confirmCall, setConfirmCall] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const callHeading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const tabs = useRef<HTMLDivElement>(null);

  const name = row.candidate.fullName;
  const first = firstNameOf(name) || name;
  const phone = row.candidate.phone?.trim() ?? '';
  const masked = formatPhoneMasked(phone);
  const dialing = callingCandidateId === row.candidateId;
  const onCall = liveOutbound?.status === 'pending' || liveOutbound?.status === 'active';
  const testing = screenCandidate?.id === row.candidateId;
  // A test call lives in this sheet and a dial is in flight: neither survives a close.
  const busyReason = dialing ? 'Placing the call. One moment.' : testing ? 'End the practice call before closing.' : undefined;
  const questions = job.screeningQuestions?.length ?? 0;

  const draft = phoneDrafts[row.candidateId];
  const phoneDirty = draft !== undefined && draft.trim() !== phone;

  // Why a phone call can't go out now; null when it can. The job's steps and the dial's own refusals
  // (hours, limits, the sample job) come from the server, in its words; only the person's own number is judged here.
  const mayAsk = can('calls.initiate');
  const readiness = useQuery({
    queryKey: jobReadinessQueryKey(job.id),
    queryFn: () => getJobReadiness(job.id),
    enabled: mayAsk,
    staleTime: 10_000,
  });
  const refusal = useQuery({
    queryKey: ['call-check', job.id, row.candidateId],
    queryFn: () => getCallCheck(job.id, row.candidateId),
    enabled: mayAsk,
    staleTime: 30_000,
    // The calling hours open and close while the page stays open.
    refetchInterval: 60_000,
  });
  const serverBlock = callBlock(readiness.data, refusal.data?.reason, toPublicId(job.id));
  const blocker: ReactNode = !phone ? (
    <>
      {first} has no mobile number yet.{' '}
      <Button type="button" variant="link" className={INLINE} onClick={() => setSheetTab('overview')}>
        Add it in their details
      </Button>
    </>
  ) : phoneDirty ? (
    <>
      Save the new mobile number first.{' '}
      <Button type="button" variant="link" className={INLINE} onClick={() => setSheetTab('overview')}>
        Go to their details
      </Button>
    </>
  ) : serverBlock ? (
    <>
      {serverBlock.text}
      {serverBlock.action ? (
        <>
          {' '}
          <Link href={serverBlock.action.href} className="font-medium text-text underline underline-offset-4">
            {serverBlock.action.label}
          </Link>
        </>
      ) : null}
    </>
  ) : onCall ? (
    'A call to this person is already in progress.'
  ) : null;
  const mayCall = mayAsk && !blocker;
  // Real calls are off for the company, or for this job's line: say so once and offer no call button.
  const realCallsOff = !outboundPhone || Boolean(readiness.data?.steps.some((s) => s.id === 'calling-number' && !s.done));

  // The latest call never connected: nothing to judge, so the footer offers another try instead.
  const missed = noConnectReason(row.callStatus, row.failureReason);
  const retry =
    mayCall && !onCall ? (
      <Button type="button" size="sm" loading={dialing} onClick={askToCall}>
        <PhoneOutgoing aria-hidden strokeWidth={1.5} />
        Call again
      </Button>
    ) : !outboundPhone && canScreen && job.agentId ? (
      <Button type="button" size="sm" onClick={() => setSheetTab('screen')}>
        <MonitorSmartphone aria-hidden strokeWidth={1.5} />
        Try a practice call
      </Button>
    ) : null;

  function askToCall() {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConfirmCall(true);
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) closeCandidate();
      }}
    >
      <SheetContent
        side="right"
        closeBlockedReason={busyReason}
        onCloseAutoFocus={onCloseAutoFocus}
        // Start on the open tab, not on Previous (whose tooltip would take the first Escape).
        onOpenAutoFocus={(event) => {
          const tab = tabs.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
          if (!tab) return;
          event.preventDefault();
          tab.focus();
        }}
      >
        <Tabs
          value={sheetTab}
          onValueChange={(value) => setSheetTab(value as CandidateSheetTab)}
          className="flex min-h-0 flex-1 flex-col"
        >
          <SheetHeader className="gap-0 pb-0 sm:pb-0">
            <div className="flex items-start gap-3">
              <UserInitials name={name} size="lg" />
              <div className="min-w-0 flex-1">
                <SheetTitle className="truncate" title={name}>{name}</SheetTitle>
                <SheetDescription className="truncate" title={job.title}>{job.title}</SheetDescription>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <IconButton
                  label="Previous candidate (K)"
                  variant="quiet"
                  size="sm"
                  tooltipSide="bottom"
                  disabled={Boolean(busyReason) || selectedVisibleIndex <= 0}
                  onClick={() => goRelativeCandidate(-1)}
                >
                  <ChevronUp aria-hidden strokeWidth={1.5} />
                </IconButton>
                <IconButton
                  label="Next candidate (J)"
                  variant="quiet"
                  size="sm"
                  tooltipSide="bottom"
                  disabled={Boolean(busyReason) || selectedVisibleIndex < 0 || selectedVisibleIndex >= visibleCount - 1}
                  onClick={() => goRelativeCandidate(1)}
                >
                  <ChevronDown aria-hidden strokeWidth={1.5} />
                </IconButton>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <StatusTag
                domain="call"
                value={row.callStatus ?? 'not_called'}
                stage={row.status}
                failureReason={row.failureReason}
                followUpPlanned={Boolean(row.followUp)}
              />
              {row.status !== 'new' ? <StageTag value={row.status} /> : null}
            </div>
            <TabsList ref={tabs} aria-label={`${first}’s sections`} className="-mx-3 mt-2 shadow-none">
              <TabsTrigger value="results">What they said</TabsTrigger>
              <TabsTrigger value="screen">Call them</TabsTrigger>
              <TabsTrigger value="overview">Their details</TabsTrigger>
            </TabsList>
          </SheetHeader>

          <SheetBody>
            <TabsContent value="results" className="pt-0">
              {(() => {
                const note = row.status === 'reviewed' ? autoAdvanceNote(stageHistory, row.fit) : null;
                return note ? (
                  <Alert kind="success" className="mb-4">
                    {note}. You can change the decision any time.
                  </Alert>
                ) : null;
              })()}
              <ReviewPanel
                key={row.candidateId}
                jobId={jobId}
                candidateId={row.candidateId}
                candidateName={name}
                stage={row.status}
                agentId={job.agentId}
                screeningQuestions={job.screeningQuestions ?? []}
                canPlayRecording={can('calls.read_recording')}
                canReadTranscript={can('calls.read_transcript')}
                canCallAgain={mayCall && !onCall}
                calling={dialing}
                followUpPlanned={Boolean(row.followUp)}
                onCallAgain={askToCall}
                onGoToCall={() => setSheetTab('screen')}
              />
            </TabsContent>

            <TabsContent value="screen" className="grid gap-4 pt-0">
              {callNotice?.kind === 'err' ? (
                <Alert kind="error" title="The call didn’t start">
                  {callNotice.text}
                </Alert>
              ) : dialing || liveOutbound ? (
                <LiveCallCard
                  name={name}
                  workLabel={job.title}
                  state={dialing ? 'dialing' : liveOutbound?.status}
                  startedAt={liveOutbound?.startedAt}
                  failureReason={liveOutbound?.failureReason ?? row.failureReason}
                  stage={row.status}
                  phone={phone}
                  onRetry={mayCall ? () => void onOutbound(row.candidateId) : undefined}
                  retrying={dialing}
                />
              ) : null}

              {row.notReached && !row.followUp ? <Alert kind="info">{NOT_REACHED_SENTENCE}</Alert> : null}

              {row.followUp ? (
                <FollowUpNotice
                  followUp={row.followUp}
                  onCancel={can('calls.initiate') ? () => onCancelFollowUp(row.candidateId) : undefined}
                />
              ) : null}

              {can('calls.initiate') ? (
                // Before the calling number is connected the practice call is the one that works, so it comes first.
                <section
                  className={`flex gap-4 rounded-card border border-border bg-canvas p-5${!outboundPhone && canScreen && job.agentId ? ' order-last' : ''}`}
                >
                  <IconTile className="max-sm:hidden">
                    <PhoneOutgoing />
                  </IconTile>
                  <div className="min-w-0 flex-1">
                    <h3 ref={callHeading} tabIndex={-1} className="m-0 text-title font-semibold text-text">
                      Phone call
                    </h3>
                    <p className="mb-0 mt-1 text-body text-text-2">
                      HRVoice calls {first}
                      {masked ? ` on ${masked}` : ''} and asks{' '}
                      {questions > 0
                        ? `the ${questions === 1 ? 'question' : `${questions} questions`} you set for this job.`
                        : 'about this job.'}
                    </p>
                    {realCallsOff ? (
                      // No grey "Call now": what does work is the practice call beside this card.
                      <RealCallsOff className="mt-3 text-body" />
                    ) : (
                      <>
                        {blocker ? <p className="mb-0 mt-3 text-body text-text">{blocker}</p> : null}
                        <Button
                          type="button"
                          className="mt-4"
                          disabled={!mayCall || onCall}
                          loading={dialing}
                          onClick={askToCall}
                        >
                          <PhoneOutgoing aria-hidden strokeWidth={1.5} />
                          Call {first} now
                        </Button>
                      </>
                    )}
                  </div>
                </section>
              ) : null}

              {/* One test-call card, on our own engine. */}
              {canScreen && job.agentId ? (
                <BrowserCallPanel
                  jobId={jobId}
                  agentId={job.agentId}
                  candidateId={row.candidateId}
                  candidateName={name}
                  questions={job.screeningQuestions ?? []}
                  // Holds the sheet on this candidate while the call runs.
                  onActiveChange={(on) => setScreenCandidate(on ? { id: row.candidateId, fullName: name } : null)}
                />
              ) : canScreen && !can('calls.initiate') ? (
                <p className="m-0 text-body text-text-2">
                  This job isn’t ready for practice calls yet. Reload the page and try again.
                </p>
              ) : null}

              {!can('calls.initiate') && !canScreen ? (
                <p className="m-0 text-body text-text-2">
                  Calls are placed by the people allowed to call candidates. Ask an admin of your company if you need to.
                </p>
              ) : null}
            </TabsContent>

            <TabsContent value="overview" className="grid gap-7 pt-0">
              <section className="grid gap-2">
                <h3 className="m-0 text-label font-semibold text-text">Mobile number</h3>
                {can('candidates.read_pii') && can('candidates.update') ? (
                  <form
                    className="flex flex-col gap-2 sm:flex-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void onSavePhone(row.candidateId);
                    }}
                  >
                    <PhoneField
                      value={draft ?? phone}
                      onChange={(e164) => setPhoneDrafts((prev) => ({ ...prev, [row.candidateId]: e164 }))}
                      aria-label={`Mobile number for ${name}`}
                      placeholder="Mobile number"
                      // Its own flex-1 would squash it to nothing in the phone's column layout.
                      className="flex-none sm:flex-1"
                    />
                    <Button
                      type="submit"
                      variant="secondary"
                      loading={savingPhoneId === row.candidateId}
                      disabled={!phoneDirty && savingPhoneId !== row.candidateId}
                    >
                      Save
                    </Button>
                  </form>
                ) : can('candidates.read_pii') ? (
                  <p className="m-0 text-body tabular-nums text-text">{phone ? formatPhone(phone) : 'Not added yet'}</p>
                ) : (
                  <p className="m-0 text-body text-text-2">Shown only to the people allowed to see contact details.</p>
                )}
              </section>

              <section className="grid gap-3">
                <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
                  <h3 className="m-0 text-label font-semibold text-text">Decision</h3>
                  {row.status !== 'new' && can('jobs.update') ? (
                    <Button
                      type="button"
                      variant="tertiary"
                      size="sm"
                      onClick={() => void onAssignmentStatusChange(row.candidateId, 'new')}
                    >
                      Clear decision
                    </Button>
                  ) : null}
                </div>
                <div>
                  {row.status === 'new' ? (
                    <p className="m-0 text-body text-text-2">No decision yet</p>
                  ) : (
                    <StageTag value={row.status} />
                  )}
                  <p className="m-0 mt-1 text-meta text-text-3">Your decision is only recorded here. HRVoice does not message the person.</p>
                  {row.status === 'declined' ? (
                    <Button
                      type="button"
                      variant="tertiary"
                      size="sm"
                      className="mt-1"
                      onClick={() => {
                        const text = `Hello ${first}, thank you for your time and for speaking with us about the ${job.title} role. We have decided not to take your application further this time. We wish you all the best.`;
                        void navigator.clipboard.writeText(text).then(
                          () => toast.success('Copied. Paste it into an email or message.'),
                          () => toast.error('Could not copy the message. Your browser blocked it.'),
                        );
                      }}
                    >
                      Copy a polite message to send them
                    </Button>
                  ) : null}
                </div>
                {can('jobs.update') ? (
                  <Field
                    label="Note for your team (optional)"
                    hint="Saved with your next decision."
                  >
                    <Input
                      value={sheetStageReason}
                      onChange={(e) => setSheetStageReason(e.target.value)}
                      placeholder="For example: strong on WMS, check salary"
                      maxLength={500}
                    />
                  </Field>
                ) : null}
                <div>
                  <h4 className="m-0 text-meta font-medium text-text-2">History</h4>
                  {stageHistoryLoading ? (
                    <div aria-busy="true" className="mt-3 grid gap-2">
                      <span className="sr-only">Loading the history</span>
                      <Skeleton className="h-3 w-3/4" />
                      <Skeleton className="h-3 w-1/2" />
                    </div>
                  ) : stageHistory.length === 0 ? (
                    <p className="m-0 mt-1 text-body text-text-3">No decisions recorded yet.</p>
                  ) : (
                    <ul role="list" className="m-0 mt-1 list-none divide-y divide-border p-0">
                      {stageHistory.slice(0, 40).map((ev) => {
                        const when = formatWhen(ev.createdAt);
                        return (
                          <li key={ev.id} className="grid gap-0.5 py-3">
                            <p className="m-0 text-body text-text">
                              {ev.automatic ? 'Moved automatically' : ev.actorName ? `${ev.actorName} changed it` : 'Changed'} from{' '}
                              {decisionLabel(ev.previous, stages)} to{' '}
                              <span className="font-medium">{decisionLabel(ev.status, stages)}</span>
                            </p>
                            {ev.reason?.trim() ? (
                              <p className="m-0 text-body text-text-2 [overflow-wrap:anywhere]">{ev.reason.trim()}</p>
                            ) : null}
                            {when ? <p className="m-0 text-meta tabular-nums text-text-3">{when}</p> : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </section>

              <section className="grid gap-1">
                <h3 className="m-0 text-label font-semibold text-text">Added</h3>
                <p className="m-0 text-body text-text-2">{sourceTag(row.candidate.source)}</p>
              </section>

              {can('candidates.delete') || can('candidates.export') ? (
                <section className="grid gap-2">
                  <h3 className="m-0 text-label font-semibold text-text">This person’s data</h3>
                  <p className="m-0 text-body text-text-2">
                    Export saves {name}’s details, calls, answers and transcripts as a file.
                    {can('candidates.delete') ? ` Delete removes ${name} and everything kept about them, recordings included.` : ''}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {can('candidates.export') ? <ExportPerson candidateId={row.candidateId} name={name} /> : null}
                    {can('candidates.delete') ? (
                      <Button type="button" variant="destructive-secondary" size="sm" onClick={() => setConfirmDelete(true)}>
                        Delete this person
                      </Button>
                    ) : null}
                  </div>
                </section>
              ) : null}

            </TabsContent>
          </SheetBody>

          {missed && (retry || can('jobs.update')) ? (
            <SheetFooter className="items-center justify-between">
              <p className="m-0 min-w-0 text-label text-text">
                <span className="text-text-3">Last call: </span>
                {missed}
              </p>
              <div className="ml-auto flex flex-wrap justify-end gap-2">
                {can('jobs.update') ? (
                  <Menu.Root>
                    <Menu.Trigger asChild>
                      <Button type="button" variant="secondary" size="sm">
                        Decide anyway
                        <ChevronDown aria-hidden strokeWidth={1.5} />
                      </Button>
                    </Menu.Trigger>
                    <Menu.Portal>
                      <Menu.Content side="top" align="end" sideOffset={6} collisionPadding={12} className={MENU.panel}>
                        <Menu.Item
                          className={MENU.item}
                          disabled={row.status === 'screening'}
                          onSelect={() => void onAssignmentStatusChange(row.candidateId, 'screening')}
                        >
                          Put on hold
                        </Menu.Item>
                        <Menu.Item
                          className={MENU.item}
                          disabled={row.status === 'declined'}
                          onSelect={() => void onAssignmentStatusChange(row.candidateId, 'declined')}
                        >
                          Not selected
                        </Menu.Item>
                      </Menu.Content>
                    </Menu.Portal>
                  </Menu.Root>
                ) : null}
                {retry}
              </div>
            </SheetFooter>
          ) : can('jobs.update') ? (
            <SheetFooter className="justify-between">
              <p className="m-0 hidden items-center gap-1.5 text-meta text-text-3 lg:flex [@media(pointer:coarse)]:hidden">
                <Kbd>J</Kbd>
                <Kbd>K</Kbd>
                next and previous candidate
              </p>
              <div className="ml-auto grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:justify-end">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={row.status === 'declined'}
                  onClick={() => void onAssignmentStatusChange(row.candidateId, 'declined')}
                >
                  Not selected
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={row.status === 'screening'}
                  onClick={() => void onAssignmentStatusChange(row.candidateId, 'screening')}
                >
                  Put on hold
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="col-span-2"
                  disabled={row.status === 'reviewed'}
                  onClick={() => void onAssignmentStatusChange(row.candidateId, 'reviewed')}
                >
                  Shortlist
                </Button>
              </div>
            </SheetFooter>
          ) : null}
        </Tabs>

        <ConfirmDialog
          open={confirmCall}
          onOpenChange={setConfirmCall}
          title={`Call ${name} now?`}
          body={`This places a real phone call${masked ? ` to ${masked}` : ''}. HRVoice asks ${
            questions > 0 ? `the ${questions === 1 ? 'question' : `${questions} questions`} you set` : 'about the job'
          } for ${job.title}.`}
          confirmLabel="Call now"
          tone="real-world"
          busy={dialing}
          onConfirm={() => {
            setSheetTab('screen');
            void Promise.resolve(onOutbound(row.candidateId)).finally(() => setConfirmCall(false));
          }}
          onCloseAutoFocus={(event) => {
            // Back to the button that asked, unless it went with the tab or is disabled by the call.
            const el = opener.current;
            if (el?.isConnected && !el.matches(':disabled')) return;
            event.preventDefault();
            callHeading.current?.focus();
          }}
        />
        <ConfirmDialog
          open={consentAsk?.id === row.candidateId}
          onOpenChange={(next) => {
            if (!next && consentAsk?.id === row.candidateId) void onConsentAnswer(row.candidateId, false);
          }}
          title={consentAsk?.title ?? ''}
          body={consentAsk?.body ?? ''}
          confirmLabel="Yes, call now"
          cancelLabel="Not sure"
          tone="real-world"
          busy={dialing}
          onConfirm={() => void onConsentAnswer(row.candidateId, true)}
        />

        {can('candidates.delete') ? (
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={`Delete ${name}?`}
            body={`This removes ${name}, their calls, recordings, transcripts and answers from HRVoice. It can’t be undone.`}
            confirmLabel="Delete this person"
            tone="danger"
            busy={deleting}
            error={deleteError}
            onConfirm={() => {
              setDeleting(true);
              setDeleteError(null);
              onDeletePerson(row.candidateId)
                .then(() => {
                  setConfirmDelete(false);
                  closeCandidate();
                })
                .catch((e: unknown) => setDeleteError(messageText(toUserMessage(e, 'delete this person'))))
                .finally(() => setDeleting(false));
            }}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
