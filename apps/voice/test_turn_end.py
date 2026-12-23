"""When does the person's turn end? A finished sentence must be answered soon, however its last words arrived.
Run: python test_turn_end.py"""
import asyncio
import os
import time
from types import SimpleNamespace as NS

os.environ.setdefault("DEEPGRAM_API_KEY", "test")

from pipecat.audio.turn.base_turn_analyzer import EndOfTurnState  # noqa: E402
from pipecat.frames.frames import TranscriptionFrame, VADUserStartedSpeakingFrame, VADUserStoppedSpeakingFrame  # noqa: E402
from pipecat.services.deepgram.stt import ListenV1Results  # noqa: E402
from pipecat.utils.asyncio.task_manager import TaskManager, TaskManagerParams  # noqa: E402

import bot  # noqa: E402


async def ends_after(text, verdict, *, empty_final, talks_again=False):
    """Seconds from the person stopping to the end of their turn (None = still waiting after 0.6 s)."""
    s = bot.SentenceEndTurnStop(grace_secs=0.1)
    s._turn_analyzer = NS(
        update_vad_start_secs=lambda _: None, clear=lambda: None, analyze_end_of_turn=lambda: _done((verdict, None)),
    )
    s._stt_timeout = 5.0  # the long wait this must not fall back to
    tasks = TaskManager()
    tasks.setup(TaskManagerParams(loop=asyncio.get_running_loop()))
    s._task_manager = tasks
    ended = asyncio.Event()

    async def stop(**_):
        ended.set()
        await s.handle_user_turn_stopped()

    s.trigger_user_turn_stopped = stop
    said = TranscriptionFrame(text, "", "")
    said.finalized = not empty_final
    if empty_final:
        await s.process_frame(said)  # the words came first; the answer to "is that all?" is empty
    await s.process_frame(VADUserStoppedSpeakingFrame(stop_secs=0.2, timestamp=time.time()))
    began = time.monotonic()
    await s.process_frame(bot.AllWordsIn() if empty_final else said)
    if talks_again:
        await s.process_frame(VADUserStartedSpeakingFrame(start_secs=0.2))
    try:
        await asyncio.wait_for(ended.wait(), 0.6)
        return time.monotonic() - began
    except asyncio.TimeoutError:
        return None


async def _done(value):
    return value


async def turns():
    done, unsure = EndOfTurnState.COMPLETE, EndOfTurnState.INCOMPLETE
    for empty_final in (False, True):
        assert await ends_after("Yes, thirty days.", done, empty_final=empty_final) < 0.05
        # The sound alone was unsure, the sentence is finished: the short extra wait, not 3 s.
        assert 0.05 < await ends_after("Thursday suits me, actually.", unsure, empty_final=empty_final) < 0.4
        # "and" is not finished: keep listening.
        assert await ends_after("I led five people and", unsure, empty_final=empty_final) is None
        # They went on talking: the turn stays open.
        assert await ends_after("Wait.", unsure, empty_final=empty_final, talks_again=True) is None


async def listener_says_when_all_words_are_in():
    stt = bot.build_stt({}, "en")
    sent = []

    async def push(frame, *_):
        sent.append(type(frame).__name__)

    stt.push_frame = push

    def answer(text, **kw):
        return ListenV1Results.model_construct(
            is_final=True, channel={"alternatives": [{"transcript": text, "confidence": 1.0, "words": []}]}, **kw)

    stt.request_finalize()
    await stt._on_message(answer("", from_finalize=True))
    assert sent == ["AllWordsIn"] and not stt._finalize_pending
    await stt._on_message(answer("", from_finalize=False))
    assert sent == ["AllWordsIn"]


def test_turn_end():
    asyncio.run(turns())


def test_listener_says_when_all_words_are_in():
    asyncio.run(listener_says_when_all_words_are_in())


if __name__ == "__main__":
    test_turn_end()
    test_listener_says_when_all_words_are_in()
    print("ok")
