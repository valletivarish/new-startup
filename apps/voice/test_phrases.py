"""Run: python test_phrases.py — every fixed line exists in every call language, in that language's script."""
import os

os.environ.setdefault("DEEPGRAM_API_KEY", "test")

import bot  # noqa: E402
import phrases  # noqa: E402

LINES = [v for k, v in vars(phrases).items() if k.isupper() and isinstance(v, dict)]
# A letter of the language's own script must be in the line (English: plain ASCII letters only).
SCRIPT = {
    "hi": (0x900, 0x97F), "mr": (0x900, 0x97F), "bn": (0x980, 0x9FF), "pa": (0xA00, 0xA7F), "gu": (0xA80, 0xAFF),
    "ta": (0xB80, 0xBFF), "te": (0xC00, 0xC7F), "kn": (0xC80, 0xCFF), "ml": (0xD00, 0xD7F), "ur": (0x600, 0x6FF),
}


def test_every_line_in_every_language():
    assert len(LINES) == 17  # still there (x2), dropped, silent, time (x3), done (x3), callback, hold on, action failed, action unsure, apology, stop calling, busy
    for lines in LINES:
        assert set(lines) == set(bot.LANGUAGE_NAMES)
        for lang, text in lines.items():
            assert text.strip()
            if lang in SCRIPT:
                lo, hi = SCRIPT[lang]
                assert any(lo <= ord(c) <= hi for c in text), (lang, text)
            else:
                assert text.isascii()


def test_only_known_languages_fall_back_to_english():
    assert phrases.say(phrases.APOLOGY, "xx") == phrases.APOLOGY["en"]
    assert phrases.say(phrases.APOLOGY, "ta") == phrases.APOLOGY["ta"]


def test_hindi_lines_fit_a_woman_or_a_man():
    # Verb forms that change with the speaker: kar rahi/raha hoon, bol rahi/raha hoon, gayi/gaya.
    for lines in LINES:
        for form in ("रही हूँ", "रहा हूँ", "रही हूं", "रहा हूं"):
            assert form not in lines["hi"], lines["hi"]


def test_closing_lines_do_not_assume_hiring():
    for lines in LINES:
        assert "hiring" not in lines["en"].lower() and "हायरिंग" not in lines["hi"]


if __name__ == "__main__":
    test_every_line_in_every_language()
    test_only_known_languages_fall_back_to_english()
    test_hindi_lines_fit_a_woman_or_a_man()
    test_closing_lines_do_not_assume_hiring()
    print("ok")
