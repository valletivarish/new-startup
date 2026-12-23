"""Run: python test_failover.py — a failing supplier hands the call to the next one; no dead air.

Real Pipecat pipelines with stand-in suppliers (the real supplier-down proofs ran against the live ones;
see docs/robustness-gaps.md B7). The voice stand-in is Sarvam's HTTP class with its network call replaced.
"""
import asyncio

from pipecat.frames.frames import EndFrame, ErrorFrame, InterruptionFrame, TTSAudioRawFrame, TTSSpeakFrame, TTSTextFrame
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.runner import PipelineRunner
from pipecat.pipeline.worker import PipelineWorker
from pipecat.processors.frame_processor import FrameProcessor
from pipecat.services.sarvam.tts import SarvamHttpTTSService

import failover as fo


async def sim_run_tts(self, text, context_id):  # replaces the network call
    if self.mode == "yield_error":
        yield ErrorFrame(error="boom")  # how ElevenLabs/Sarvam HTTP report a bad status
    elif self.mode == "raise":
        raise RuntimeError("connection reset")
    elif self.mode == "late":  # slower than the wait, then plays anyway
        await asyncio.sleep(1.2)
        yield TTSAudioRawFrame(b"\x01\x00" * 160, self.sample_rate, 1, context_id=context_id)
    elif self.mode == "mute":  # accepts the text, plays nothing, returns at once
        return
    elif self.mode == "silent":
        await asyncio.sleep(30)
        yield None
    elif self.mode == "stall":  # starts the line, then hangs
        yield TTSAudioRawFrame(b"\x01\x00" * 160, self.sample_rate, 1, context_id=context_id)
        await asyncio.sleep(30)
    else:
        self.spoken.append(text)
        yield TTSAudioRawFrame(b"\x01\x00" * 160, self.sample_rate, 1, context_id=context_id)


SarvamHttpTTSService.run_tts = sim_run_tts


class Voice(fo.Watched, SarvamHttpTTSService):
    mode = "ok"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.spoken = []  # the lines this voice really played


class Sink(FrameProcessor):
    def __init__(self):
        super().__init__()
        self.audio = []
        self.text = []  # what the transcript would get

    async def process_frame(self, frame, direction):
        await super().process_frame(frame, direction)
        if isinstance(frame, TTSAudioRawFrame):
            self.audio.append(frame)
        if isinstance(frame, TTSTextFrame):
            self.text.append(frame.text)
        await self.push_frame(frame, direction)


def voice(mode):
    v = Voice(api_key="x", aiohttp_session=None, settings=SarvamHttpTTSService.Settings(model="bulbul:v3", voice="shubh", language="en-IN"))
    v.mode = mode
    return v


async def speak(voices, *lines, wait=1.5):
    sink = Sink()
    exhausted = []

    async def note(*_args):
        exhausted.append(1)

    voices.strategy.add_event_handler("on_exhausted", note)
    worker = PipelineWorker(Pipeline([voices, sink]))
    for line in lines:
        await worker.queue_frame(TTSSpeakFrame(line))
    task = asyncio.create_task(PipelineRunner(handle_sigint=False).run(worker))
    await asyncio.sleep(wait)
    sink.mark = (list(sink.text), len(sink.audio))  # what the caller had heard when the wait was up
    await worker.queue_frame(EndFrame())
    await asyncio.wait_for(task, 10)
    return sink, exhausted


def run_case(first_mode, second_mode="ok", wait=1.5, lines=("Hello there.",)):
    first, second = voice(first_mode), voice(second_mode)
    first.hear_secs = second.hear_secs = 0.6
    voices = fo.failover([first, second])
    fo.respeak_on_switch(voices)
    sink, exhausted = asyncio.run(speak(voices, *lines, wait=wait))
    return first, second, voices, sink, exhausted


def test_a_voice_error_moves_the_line_to_the_second_voice():
    for mode in ("yield_error", "raise"):
        first, second, voices, sink, exhausted = run_case(mode)
        assert voices.strategy.active_service is second, mode
        assert second.line == "Hello there." and second.heard and len(sink.audio) >= 1, mode
        assert not exhausted


def test_a_silent_voice_is_replaced_after_the_wait():
    first, second, voices, sink, exhausted = run_case("silent", wait=2.5)
    assert voices.strategy.active_service is second and len(sink.audio) >= 1


def test_a_voice_that_answers_late_does_not_repeat_the_line():
    first, second, voices, sink, _ = run_case("late", wait=2.5)
    assert voices.strategy.active_service is second and first.muted
    assert len(sink.audio) == 1  # the second voice's; the first one's late sound was dropped


def test_every_line_queued_behind_a_dead_voice_is_spoken_by_the_next():
    reply = ("Thanks for that.", "What is your notice period?", "And your expected CTC?")
    for mode in ("yield_error", "mute"):
        first, second, voices, sink, _ = run_case(mode, lines=reply, wait=10)
        assert voices.strategy.active_service is second, mode
        assert len(sink.audio) == 3, (mode, len(sink.audio))  # one clip per sentence


def test_lines_queued_behind_a_voice_that_hangs_are_all_spoken_by_the_backup_in_order():
    reply = ("Thanks for that.", "What is your notice period?", "And your expected CTC?")
    first, second, voices, sink, _ = run_case("silent", lines=reply, wait=4)
    assert voices.strategy.active_service is second
    assert sink.mark == (list(reply), 3)  # all three, once each, in order, within seconds
    assert second.spoken == list(reply) and first.spoken == []


def test_a_voice_that_hangs_in_the_middle_of_a_line_does_not_block_the_next_ones():
    reply = ("Thanks for that.", "What is your notice period?")
    first, second, voices, sink, _ = run_case("stall", lines=reply, wait=4)
    assert voices.strategy.active_service is second and second.spoken == [reply[1]]
    assert sink.mark[1] == 2  # half of the first line, then the second line from the backup, within seconds


def test_a_line_re_spoken_after_a_switch_is_in_the_transcript_once():
    for mode in ("mute", "yield_error", "silent"):
        first, second, voices, sink, _ = run_case(mode, wait=4)
        assert sink.text == ["Hello there."], (mode, sink.text)


def test_sentences_of_one_reply_share_a_context_and_are_all_kept():
    async def go(mode):
        v = voice(mode)
        v.hear_secs = 30
        for text in ("Thanks for that.", "What is your notice period?", "And your expected CTC?"):
            async for _ in v.run_tts(text, "ctx"):  # one context id, as for a model reply
                pass
        left = [t for _, t in v.unheard]
        v._stop_dog()
        return left

    assert len(asyncio.run(go("mute"))) == 3  # none played: none dropped
    assert asyncio.run(go("ok")) == []  # each one cleared by its own sound


def test_characters_of_lines_the_dead_voice_never_played_are_refunded():
    first, second = voice("mute"), voice("ok")
    first.hear_secs = second.hear_secs = 0.6
    voices = fo.failover([first, second])
    refunds = []
    fo.respeak_on_switch(voices, refunds.append)
    asyncio.run(speak(voices, "Hello there.", wait=2.5))
    assert refunds == [len("Hello there.")]


def test_a_healthy_voice_stays():
    first, second, voices, sink, _ = run_case("ok")
    assert voices.strategy.active_service is first and second.line == "" and len(sink.audio) >= 1


def test_never_goes_back_and_reports_when_nothing_is_left():
    first, second, voices, sink, exhausted = run_case("yield_error", "yield_error", wait=2.0)
    assert voices.strategy.active_service is second  # did not bounce back to the first
    assert exhausted and not sink.audio


def test_a_line_of_only_punctuation_is_not_a_failure():
    first, second, voices, sink, exhausted = run_case("yield_error", lines=("...",))
    assert voices.strategy.active_service is first and not exhausted


def test_a_line_the_caller_talked_over_is_not_spoken_again():
    async def go():
        v = voice("mute")  # takes the line, plays nothing, and the wait is long: the line stays unheard
        worker = PipelineWorker(Pipeline([v, Sink()]))
        task = asyncio.create_task(PipelineRunner(handle_sigint=False).run(worker))
        await worker.queue_frame(TTSSpeakFrame("Old line the caller talked over."))
        await asyncio.sleep(0.3)
        assert v.unheard
        await worker.queue_frame(InterruptionFrame())
        await asyncio.sleep(0.3)
        await worker.queue_frame(EndFrame())
        await asyncio.wait_for(task, 10)
        return v.unheard

    assert asyncio.run(go()) == []


if __name__ == "__main__":
    test_a_line_the_caller_talked_over_is_not_spoken_again()
    test_a_voice_error_moves_the_line_to_the_second_voice()
    test_a_silent_voice_is_replaced_after_the_wait()
    test_a_voice_that_answers_late_does_not_repeat_the_line()
    test_every_line_queued_behind_a_dead_voice_is_spoken_by_the_next()
    test_lines_queued_behind_a_voice_that_hangs_are_all_spoken_by_the_backup_in_order()
    test_a_voice_that_hangs_in_the_middle_of_a_line_does_not_block_the_next_ones()
    test_a_line_re_spoken_after_a_switch_is_in_the_transcript_once()
    test_sentences_of_one_reply_share_a_context_and_are_all_kept()
    test_characters_of_lines_the_dead_voice_never_played_are_refunded()
    test_a_healthy_voice_stays()
    test_never_goes_back_and_reports_when_nothing_is_left()
    test_a_line_of_only_punctuation_is_not_a_failure()
    print("ok")
