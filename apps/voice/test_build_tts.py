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
    async def build():  # the HTTP voice shares one connection pool, made inside the call's event loop
        return bot.build_tts({"engine": "own_loop_elevenlabs_voice", "voiceId": "90ipbRoKi4CpHXvKVtl0", "voiceStyle": "upbeat"}, "hi")

    tts = asyncio.run(build())
    assert tts._settings.voice == "90ipbRoKi4CpHXvKVtl0" and tts._settings.model == "eleven_v4_turbo"
    assert tts._settings.stability == 0.35 and tts._settings.speed == 1.1
    assert bot.speaker({"engine": "own_loop_elevenlabs_voice", "speaker": "man"}) == "man"
    assert bot.speaker({"engine": "own_loop_elevenlabs_voice"}) is None


def test_a_premium_voice_with_no_key_speaks_as_the_backup_instead_of_failing_the_call():
    import os
    key = os.environ.pop("ELEVENLABS_API_KEY", None)
    try:
        for who, name in (("woman", "Kore"), ("man", "Iapetus")):
            tts = bot.build_tts({"engine": "own_loop_elevenlabs_voice", "voiceId": "x", "speaker": who}, "hi")
            assert tts._settings.voice == f"hi-IN-Chirp3-HD-{name}", tts._settings
    finally:
        if key is not None:
            os.environ["ELEVENLABS_API_KEY"] = key


def test_a_demo_with_no_elevenlabs_key_never_speaks_in_a_plainer_voice():
    import os
    key = os.environ.pop("ELEVENLABS_API_KEY", None)
    try:
        try:
            bot.build_tts({"engine": "own_loop_elevenlabs_voice", "voiceId": "x", "speaker": "woman", "mainVoiceOnly": True}, "en")
            raise AssertionError("a demo took the backup voice")
        except RuntimeError:
            pass
    finally:
        if key is not None:
            os.environ["ELEVENLABS_API_KEY"] = key


def test_backup_voice_for_a_google_call_keeps_the_gender():
    import os
    os.environ.update(ELEVENLABS_API_KEY="t", ELEVENLABS_DEFAULT_VOICE_ID="woman-id", ELEVENLABS_DEFAULT_VOICE_ID_MAN="man-id")
    os.environ.pop("SARVAM_API_KEY", None)

    async def build(speaker):
        return bot.build_backup_tts(plan(speaker=speaker), "ta")

    assert asyncio.run(build("man"))._settings.voice == "man-id"
    assert asyncio.run(build("woman"))._settings.voice == "woman-id"


def test_a_sarvam_call_speaks_its_own_language_and_urdu_never_reaches_it():
    import os
    os.environ.setdefault("SARVAM_API_KEY", "test")
    sarvam = {"engine": "own_loop_sarvam_voice", "voiceId": "shubh", "speaker": "man"}
    for lang in bot.SARVAM_LANGS:
        assert bot.build_tts(sarvam, lang)._settings.language == f"{lang}-IN", lang
    ur = bot.build_tts(sarvam, "ur")  # Bulbul has no Urdu: Chirp 3 HD, the same gender
    assert isinstance(ur, bot.GoogleVoiceTTS) and ur._settings.voice == "ur-IN-Chirp3-HD-Iapetus", ur
    assert set(bot.LANGUAGE_NAMES) - bot.SARVAM_LANGS == {"ur"}


def test_the_thinking_setting_fits_the_model():
    flash3 = bot.thinking_for("gemini-3.5-flash")
    assert flash3.thinking_level == "minimal" and flash3.thinking_budget is None
    flash25 = bot.thinking_for("gemini-2.5-flash")
    assert flash25.thinking_budget == 0 and flash25.thinking_level is None
    import os
    os.environ["GEMINI_API_KEY"] = "t"
    os.environ["GEMINI_MODEL"] = "gemini-2.5-flash-lite"
    try:
        assert bot.build_llm("p")._settings.thinking.thinking_budget == 0
    finally:
        del os.environ["GEMINI_MODEL"]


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
    assert tts.fallback_characters == len("Hello")


if __name__ == "__main__":
    test_a_premium_voice_with_no_key_speaks_as_the_backup_instead_of_failing_the_call()
    test_a_demo_with_no_elevenlabs_key_never_speaks_in_a_plainer_voice()
    test_backup_voice_for_a_google_call_keeps_the_gender()
    test_a_sarvam_call_speaks_its_own_language_and_urdu_never_reaches_it()
    test_the_thinking_setting_fits_the_model()
    test_google_chirp_voice()
    test_gemini_only_where_supported()
    test_speaking_style_sets_the_delivery()
    test_elevenlabs_voice_and_style()
    test_language_rules()
    test_safety_rules_in_every_language()
    test_transcript_times_user_turns()
    test_gemini_failure_falls_back_to_chirp()
    print("ok")
