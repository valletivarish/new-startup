"""Run: python test_reuse.py — a line said twice is made by the supplier twice, and played from disk after that."""
import asyncio
import os
import tempfile

os.environ["TTS_REUSE_DIR"] = tempfile.mkdtemp()

from pipecat.frames.frames import ErrorFrame, TTSAudioRawFrame

import reuse


class Supplier:  # stands in for an HTTP voice with word timings (ElevenLabs)
    sample_rate = 8000
    _settings = "voice=anika model=v4"
    fail = False

    def __init__(self):
        self.made, self.words, self._cumulative_time, self._previous_text = [], [], 0.0, ""

    async def stop_ttfb_metrics(self):
        pass

    async def add_word_timestamps(self, word_times, context_id=None, **kwargs):
        self.words.append((list(map(tuple, word_times)), kwargs))

    async def run_tts(self, text, context_id):
        self.made.append(text)
        if self.fail:
            yield ErrorFrame(error="boom")
            return
        yield TTSAudioRawFrame(b"\x01\x00" * 80, self.sample_rate, 1, context_id=context_id)
        await self.add_word_timestamps([("One", self._cumulative_time), ("moment.", self._cumulative_time + 0.3)], context_id, includes_inter_frame_spaces=None)
        yield TTSAudioRawFrame(b"\x02\x00" * 80, self.sample_rate, 1, context_id=context_id)
        self._cumulative_time += 0.9
        self._previous_text = f"{self._previous_text} {text}".strip()


class Voice(reuse.Reused, Supplier):
    pass


async def speak(voice, text, ctx="c"):
    return [f async for f in voice.run_tts(text, ctx)]


def audio(frames):
    return [f.audio for f in frames if isinstance(f, TTSAudioRawFrame)]


def test_the_third_time_is_played_from_disk_with_the_same_sound_and_words():
    reuse._asked.clear()
    v = Voice()
    first, second = asyncio.run(speak(v, "One moment.")), asyncio.run(speak(v, "One moment."))
    assert v.made == ["One moment."] * 2
    other = Voice()  # another call, same voice
    other._cumulative_time = 5.0
    third = asyncio.run(speak(other, "One moment.", "d"))
    assert other.made == [], "the supplier was asked again"
    assert audio(third) == audio(first) == audio(second)
    assert all(f.context_id == "d" for f in third)
    assert other.words == [([("One", 5.0), ("moment.", 5.3)], {"includes_inter_frame_spaces": None})]
    assert abs(other._cumulative_time - 5.9) < 1e-9 and other._previous_text == "One moment."


def test_a_one_off_reply_a_long_reply_and_a_failed_line_are_not_kept():
    reuse._asked.clear()
    v = Voice()
    asyncio.run(speak(v, "So you led a team of six?"))
    long = "word " * 80
    for _ in range(3):
        asyncio.run(speak(v, long))
    v.fail = True
    for _ in range(3):
        asyncio.run(speak(v, "Are you still there?"))
    v.fail = False
    asyncio.run(speak(v, "Are you still there?"))
    assert v.made == ["So you led a team of six?"] + [long] * 3 + ["Are you still there?"] * 4


def test_another_voice_or_style_never_gets_this_clip():
    reuse._asked.clear()
    v = Voice()
    for _ in range(2):
        asyncio.run(speak(v, "Thank you, goodbye."))
    other = Voice()
    other._settings = "voice=raju model=v4"
    asyncio.run(speak(other, "Thank you, goodbye."))
    assert other.made == ["Thank you, goodbye."]


def test_switched_off_it_always_asks_the_supplier():
    reuse._asked.clear()
    os.environ["TTS_REUSE"] = "off"
    try:
        v = Voice()
        for _ in range(3):
            asyncio.run(speak(v, "One moment please."))
        assert len(v.made) == 3
    finally:
        del os.environ["TTS_REUSE"]


if __name__ == "__main__":
    test_the_third_time_is_played_from_disk_with_the_same_sound_and_words()
    test_a_one_off_reply_a_long_reply_and_a_failed_line_are_not_kept()
    test_another_voice_or_style_never_gets_this_clip()
    test_switched_off_it_always_asks_the_supplier()
    print("ok")
