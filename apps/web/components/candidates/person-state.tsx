import { NOT_REACHED_SHORT, followUpShort } from '@/lib/follow-up';
import type { FollowUp } from '@/lib/api';
import { StageTag, StatusTag } from '../ui/state-tag';

/**
 * Where a person stands on their job, as one state, in Home's queue order: a call in progress
 * first, then a decision, then what waits on you. One tag per person, so a row never says
 * "Not called yet" beside "Call ended".
 */
export type PersonState = 'calling' | 'review' | 'retry' | 'hold' | 'new' | 'decided';

export function personState(stage: string | null | undefined, callStatus: string | null | undefined): PersonState {
  if (callStatus === 'calling') return 'calling';
  if (stage === 'reviewed' || stage === 'declined') return 'decided';
  if (callStatus === 'completed') return 'review';
  if (callStatus === 'failed') return 'retry';
  return stage === 'screening' ? 'hold' : 'new';
}

/**
 * The person's one state as a tag: the stage once it is a decision or on hold, else the call,
 * which names why it didn't connect when the row says ("Rang out", "Voicemail"). A call HRVoice
 * has planned to them shows under it ("Calling again today at 6 pm").
 */
export function PersonStateTag({
  stage,
  callStatus,
  failureReason,
  followUp,
  notReached,
}: {
  stage: string;
  callStatus?: string | null;
  failureReason?: string | null;
  followUp?: FollowUp | null;
  notReached?: boolean;
}) {
  const state = personState(stage, callStatus);
  const tag =
    state === 'decided' || state === 'hold' ? (
      <StageTag value={stage} />
    ) : (
      <StatusTag domain="call" value={callStatus ?? 'not_called'} stage={stage} failureReason={failureReason} followUpPlanned={!!followUp} />
    );
  // Not once a decision is made or a call is under way: those end the plan.
  const note = state === 'decided' || state === 'calling' ? null : followUp ? followUpShort(followUp) : notReached ? NOT_REACHED_SHORT : null;
  return note ? (
    <span className="grid justify-items-start gap-0.5">
      {tag}
      <span className="text-meta text-text-3">{note}</span>
    </span>
  ) : (
    tag
  );
}
