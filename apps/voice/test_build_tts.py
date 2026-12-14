"""Run: python test_build_tts.py — Google voice selection, language rules, Gemini → Chirp fallback."""
import asyncio

from pipecat.services.google.tts import GoogleTTSService

GoogleTTSService._create_client = lambda self, *_a: None  # no Google credentials needed here

import bot  # noqa: E402


def plan(**kw):
    return {"engine": "own_loop_google_voice", "voiceId": "te-IN-Chirp3-HD-Kore", **kw}


def test_google_chirp_voice():
    tts = bot.build_tts(plan(), "te")
    assert isinstance(tts, bot.GoogleVoiceTTS)
    assert tts._settings.voice == "te-IN-Chirp3-HD-Kore"
    assert str(tts._settings.language) in ("te-IN", "Language.TE_IN")
    assert tts._init_sample_rate == 8000 and not tts._gemini


def test_gemini_only_where_supported():
    assert bot.build_tts(plan(ttsModel="gemini_flash", voiceId="en-IN-Chirp3-HD-Iapetus"), "en")._gemini
    assert not bot.build_tts(plan(ttsModel="gemini_flash", voiceId="bn-IN-Chirp3-HD-Kore"), "bn")._gemini


def test_speaking_style_sets_the_delivery():
    assert bot.build_tts(plan(ttsModel="gemini_flash"), "en")._style_prompt == bot.GEMINI_TTS_PROMPTS["warm"]
    upbeat = bot.build_tts(plan(ttsModel="gemini_flash", voiceStyle="upbeat", voiceId="en-IN-Chirp3-HD-Achird"), "en")
    assert upbeat._style_prompt.startswith("Upbeat") and upbeat._settings.voice == "en-IN-Chirp3-HD-Achird"
    assert bot.style_of({"voiceStyle": "shouty"}) == "warm"


def test_elevenlabs_voice_and_style():
    import os
    os.environ.setdefault("ELEVENLABS_API_KEY", "test")
    tts = bot.build_tts({"engine": "own_loop_elevenlabs_voice", "voiceId": "90ipbRoKi4CpHXvKVtl0", "voiceStyle": "upbeat"}, "hi")
    assert tts._settings.voice == "90ipbRoKi4CpHXvKVtl0"
    assert tts._settings.stability == 0.35 and tts._settings.speed == 1.05
    assert bot.speaker({"engine": "own_loop_elevenlabs_voice", "speaker": "man"}) == "man"
    assert bot.speaker({"engine": "own_loop_elevenlabs_voice"}) is None


def test_language_rules():
    assert "never transliterate" in bot.phone_rules("en")
    assert "Tamil" in bot.phone_rules("ta") and "never transliterate" in bot.phone_rules("ta")
    assert bot.STT_LANGUAGE.get("ta", "ta") == "ta" and bot.STT_LANGUAGE["hi"] == "multi"


def test_safety_rules_in_every_language():
    for lang in ("en", "hi", "ta"):
        rules = bot.phone_rules(lang)
        for topic in ("age", "religion", "caste", "marital status", "family plans", "health"):
            assert topic in rules
        assert "Never tell the candidate they are rejected" in rules
        assert "next step" in rules


def test_transcript_times_user_turns():
    class Ctx:
        def get_messages(self):
            return [
                {"role": "assistant", "content": "Hi"},
                {"role": "user", "content": "Hello"},
                {"role": "assistant", "content": "CTC?"},
                {"role": "user", "content": [{"text": "18 lakh"}]},
                {"role": "user", "content": "more"},
            ]

    turns = bot.transcript_of(Ctx(), [3.2, 9.8])
    assert turns[1] == {"role": "user", "message": "Hello", "timeInCallSecs": 3.2}
    assert turns[3]["timeInCallSecs"] == 9.8 and "timeInCallSecs" not in turns[4]
    assert "timeInCallSecs" not in turns[0] and bot.transcript_of(Ctx())[1] == {"role": "user", "message": "Hello"}


def test_gemini_failure_falls_back_to_chirp():
    tts = bot.build_tts(plan(ttsModel="gemini_flash", voiceId="en-IN-Chirp3-HD-Kore"), "en")
    used = []

    async def fake_stream(config, text, context_id, prompt=None):
        used.append((config.voice.name, config.voice.model_name))
        if config.voice.model_name:
            raise RuntimeError("429 quota")
        yield "audio"

    tts._stream_tts = fake_stream

    async def collect():
        return [f async for f in tts.run_tts("Hello", "ctx")]

    frames = asyncio.run(collect())
    assert used == [("Kore", "gemini-2.5-flash-tts"), ("en-IN-Chirp3-HD-Kore", "")], used
    assert frames == ["audio"]


if __name__ == "__main__":
    test_google_chirp_voice()
    test_gemini_only_where_supported()
    test_speaking_style_sets_the_delivery()
    test_elevenlabs_voice_and_style()
    test_language_rules()
    test_safety_rules_in_every_language()
    test_transcript_times_user_turns()
    test_gemini_failure_falls_back_to_chirp()
    print("ok")
