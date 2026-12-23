'use client';

import { useRef, useState } from 'react';
import { PhoneIncoming, PhoneOutgoing } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { agentStateFor } from '@/components/shared/agent-state';
import { AnswersList } from '@/components/shared/answers-list';
import { RecordingPlayer, type RecordingPlayerHandle } from '@/components/shared/recording-player';
import { TranscriptCard, toTranscriptTurns } from '@/components/shared/transcript';
import { hasVoiceSessionRecording, voiceSessionRecordingUrl, type CandidateScreeningResults } from '@/lib/api';
import { callStateKey } from '@/lib/status-labels';
import { firstNameOf } from '@/components/home/copy';
import { answerItems } from './answers';
import { hasPlayableRecording } from './screening-answers';
import { FitBlock } from './fit-chips';

export function sessionHasResults(session: CandidateScreeningResults): boolean {
  return Boolean(session.summary?.trim() || session.transcript?.length || session.structuredAnswers);
}

/**
 * One call's evidence, in reading order: the summary, the answers to the job's questions,
 * then the transcript card with the recording at its foot. The agent's face acts out what
 * really happened (done, missed, writing up); the tag says it in words.
 */
export function ScreeningSessionCard({
  session,
  agentId,
  candidateName,
  stage,
  screeningQuestions,
  canPlayRecording,
  canCallAgain,
  calling,
  followUpPlanned = false,
  onCallAgain,
}: {
  session: CandidateScreeningResults;
  agentId: string | null;
  candidateName: string;
  /** The candidate's stage: a finished call reads "Ready for review" while it is undecided. */
  stage: string;
  screeningQuestions: readonly { id: string; label: string }[];
  canPlayRecording: boolean;
  canCallAgain: boolean;
  calling: boolean;
  /** A call is still planned: only then does "asked to be called later" still hold. */
  followUpPlanned?: boolean;
  /** Asks to place another real call (the caller confirms first). */
  onCallAgain?: () => void;
}) {
  const player = useRef<RecordingPlayerHandle>(null);
  const [time, setTime] = useState<number | null>(null);
  // The server said this call kept no recording: stop promising one in the header.
  const [noRecording, setNoRecording] = useState(false);
  const first = firstNameOf(candidateName) || candidateName;
  const turns = toTranscriptTurns(session.transcript, first);
  const answers = answerItems(session.structuredAnswers, screeningQuestions);
  const hasResults = sessionHasResults(session);
  const live = session.status === 'pending' || session.status === 'active';
  const failed = session.status === 'failed';
  const shown = callStateKey({ callStatus: session.status, stage, hasResults, failureReason: session.failureReason, followUpPlanned });
  // Live: who spoke last. After the call: what became of it.
  const face = live ? (turns.at(-1)?.speaker === 'agent' ? 'speaking' : 'listening') : agentStateFor(shown);
  const maybeRecording =
    canPlayRecording && hasPlayableRecording(session) && session.voiceSessionId && agentId
      ? { agentId, id: session.voiceSessionId }
      : null;
  // Ask whether the audio exists before pointing a player at it: no request for audio that isn't there.
  const audio = useQuery({
    queryKey: ['recording-status', maybeRecording?.id],
    queryFn: () => hasVoiceSessionRecording(maybeRecording!.agentId, maybeRecording!.id),
    enabled: maybeRecording !== null,
    staleTime: 60_000,
  });
  const recording = maybeRecording && audio.data === true ? voiceSessionRecordingUrl(maybeRecording.agentId, maybeRecording.id) : null;

  // A finished call with no audio says so, without asking the server for it.
  const quietNoRecording =
    canPlayRecording && !recording && !live && !failed && hasResults && !(maybeRecording && audio.isPending);

  const callAgain =
    canCallAgain && onCallAgain ? (
      <Button type="button" variant="secondary" size="sm" loading={calling} onClick={onCallAgain}>
        <PhoneOutgoing aria-hidden strokeWidth={1.5} />
        Call again
      </Button>
    ) : null;

  // Nothing came back yet, or the call never connected: one line says why, in the card's foot.
  const note = failed
    ? 'The call didn’t connect, so there is nothing to review.'
    : !hasResults && !live
      ? 'The summary and answers appear here once the call is written up.'
      : null;

  // A time pill jumps the recording there, and the transcript follows (with or without a recording).
  const seek = (at: number) => {
    setTime(at);
    player.current?.seek(at);
  };

  return (
    <div className="grid gap-5">
      {session.incomingTo ? (
        <p className="m-0 flex items-center gap-2 text-meta text-text-2">
          <PhoneIncoming aria-hidden strokeWidth={1.5} className="size-4" />
          {first} called {session.incomingTo}. HRVoice answered.
        </p>
      ) : null}
      {session.fit && session.fit.items.length > 0 ? (
        <FitBlock
          fit={session.fit}
          onSeek={turns.length > 0 || recording ? seek : undefined}
          playable={Boolean(recording) && !noRecording}
        />
      ) : null}

      {session.summary?.trim() ? (
        <section className="rounded-card-sm bg-subtle p-4">
          <h3 className="m-0 text-label font-semibold text-text">Summary</h3>
          <p className="mb-0 mt-1.5 text-body leading-relaxed text-text [overflow-wrap:anywhere]">
            {session.summary.trim()}
          </p>
        </section>
      ) : null}

      {session.structuredAnswers && answers.length > 0 ? (
        <section className="grid gap-3">
          <h3 className="m-0 text-label font-semibold text-text">Answers</h3>
          <AnswersList items={answers} />
        </section>
      ) : null}

      <TranscriptCard
        title="HRVoice"
        subtitle={recording && !noRecording ? 'What was said, and the recording' : turns.length > 0 ? 'What was said' : undefined}
        agentState={face}
        turns={turns}
        currentTime={time}
        onPlayFrom={recording && !noRecording ? (at) => player.current?.seek(at) : undefined}
        label={`What was said in the call with ${candidateName}`}
        contactLabel={first}
        // Full height, in the drawer's (or page's) own scroll: no scroll box inside a scroll box.
        transcriptClassName="overflow-visible"
        footer={
          recording || note || quietNoRecording ? (
            <div className="grid gap-3">
              {recording ? (
                <RecordingPlayer
                  ref={player}
                  src={recording}
                  onTimeChange={setTime}
                  onMissing={() => setNoRecording(true)}
                  label={`Recording of the call with ${candidateName}`}
                />
              ) : null}
              {quietNoRecording ? <p className="m-0 px-1 text-meta text-text-3">No recording for this call</p> : null}
              {note ? (
                <div className="flex flex-wrap items-center justify-between gap-3 px-1">
                  <p className="m-0 text-meta text-text-2">{note}</p>
                  {failed ? callAgain : null}
                </div>
              ) : null}
            </div>
          ) : undefined
        }
      />

      {!failed && !live && callAgain ? <div className="flex">{callAgain}</div> : null}
    </div>
  );
}
