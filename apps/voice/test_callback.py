"""Run: python test_callback.py — 'call me later': the clock the model sees, the time we keep."""
import os
from datetime import datetime

os.environ.setdefault("DEEPGRAM_API_KEY", "test")

import bot  # noqa: E402
from callback import IST, callback_at, clock_rule  # noqa: E402

NOW = datetime(2026, 12, 22, 14, 5, tzinfo=IST)  # a Tuesday, 2:05 pm
HOURS = {"startHour": 9, "endHour": 20}


def test_the_model_is_told_the_date_and_day_in_india():
    rule = clock_rule(NOW, HOURS)
    assert "Tuesday 22 December 2026, 2:05 pm in India" in rule and "Wednesday 23 December 2026" in rule
    assert "9 am and 8 pm India time" in rule and "nearest time inside it" in rule
    assert "callback_requested" in rule and "candidate_asked_to_stop" in rule


def test_without_calling_hours_the_rule_still_works_and_states_none():
    for missing in (None, {}, {"startHour": 9}, {"startHour": 0, "endHour": 24}):
        rule = clock_rule(NOW, missing)
        assert "callback_requested" in rule and "only phones between" not in rule


def test_the_prompt_carries_the_rule_for_screening_calls_only():
    assert "callback_requested" in bot.system_prompt({"prompt": "P"}, "en", NOW)
    assert "callback_requested" not in bot.system_prompt({"kind": "receptionist", "prompt": "P"}, "en", NOW)
    assert "callback_requested" in bot.END_CALL.properties["reason"]["enum"]
    assert "time" in bot.END_CALL.properties and "time" not in bot.END_CALL.required
    desk = bot.end_call_tool({"kind": "receptionist"})
    assert "callback_requested" not in desk.properties["reason"]["enum"] and "time" not in desk.properties
    assert bot.end_call_tool({}) is bot.END_CALL


def test_the_rule_does_not_contradict_itself():
    rule = clock_rule(NOW, None)
    assert "offer one yourself" in rule and "they have none in mind" in rule
    assert "If they name no time" not in rule


def test_a_callback_is_not_refused_as_too_early():
    assert not bot.premature_end("callback_requested", [], [{"id": "q"}] * 3)


def test_the_time_is_kept_as_iso_with_india_offset():
    assert callback_at("2026-12-23T16:00", HOURS, NOW) == "2026-12-23T16:00:00+05:30"
    assert callback_at("2026-12-23 16:30", None, NOW) == "2026-12-23T16:30:00+05:30"  # no calling hours: no limit
    assert callback_at("2026-12-23T10:30:00Z", HOURS, NOW) == "2026-12-23T16:00:00+05:30"  # UTC, converted


def test_no_time_or_nonsense_or_the_past_is_null():
    for raw in (None, "", "   ", "tomorrow evening", "2026-13-45T99:00", 5, "2026-12-22T09:00"):
        assert callback_at(raw, HOURS, NOW) is None, raw


def test_a_time_outside_the_hours_moves_to_the_next_opening_never_earlier():
    assert callback_at("2026-12-23T07:00", HOURS, NOW) == "2026-12-23T09:00:00+05:30"  # before opening: that day's opening
    assert callback_at("2026-12-22T20:15", HOURS, NOW) == "2026-12-23T09:00:00+05:30"  # after closing: tomorrow, not 7:30 pm today
    assert callback_at("2026-12-22T23:00", HOURS, NOW) == "2026-12-23T09:00:00+05:30"
    assert callback_at("2026-12-23T02:00", HOURS, NOW) == "2026-12-23T09:00:00+05:30"  # small hours: the morning
    assert callback_at("2026-12-23T20:00", HOURS, NOW) == "2026-12-24T09:00:00+05:30"  # closing time itself is outside
    late = datetime(2026, 12, 22, 19, 45, tzinfo=IST)
    assert callback_at("2026-12-22T20:30", HOURS, late) == "2026-12-23T09:00:00+05:30"
    for raw in ("2026-12-22T20:15", "2026-12-23T20:00", "2026-12-23T07:00"):  # never earlier than they asked
        assert callback_at(raw, HOURS, NOW) >= datetime.fromisoformat(raw).replace(tzinfo=IST).isoformat()


def test_a_screening_call_that_cannot_ring_back_does_not_offer_it():
    plan = {"prompt": "P", "canCallBack": False}
    p = bot.system_prompt(plan, "en", NOW)
    assert "callback_requested" not in p and "Tomorrow is" not in p and "only phones between" not in p
    assert "call again" in p and "candidate_asked_to_stop" in p
    tool = bot.end_call_tool(plan)
    assert "callback_requested" not in tool.properties["reason"]["enum"] and "time" not in tool.properties
    # Missing or true: today's behaviour.
    for same in ({"prompt": "P"}, {"prompt": "P", "canCallBack": True}):
        assert bot.system_prompt(same, "en", NOW) == bot.system_prompt({"prompt": "P"}, "en", NOW)
        assert "callback_requested" in bot.system_prompt(same, "en", NOW)
    assert bot.end_call_tool({"canCallBack": True}) is bot.END_CALL
    # An assistant's call too.
    a = bot.system_prompt({"kind": "assistant", "prompt": "P", "canCallBack": False}, "en", NOW)
    assert "callback_requested" not in a and "person_asked_to_stop" in a


if __name__ == "__main__":
    test_the_model_is_told_the_date_and_day_in_india()
    test_without_calling_hours_the_rule_still_works_and_states_none()
    test_the_prompt_carries_the_rule_for_screening_calls_only()
    test_the_rule_does_not_contradict_itself()
    test_a_callback_is_not_refused_as_too_early()
    test_the_time_is_kept_as_iso_with_india_offset()
    test_no_time_or_nonsense_or_the_past_is_null()
    test_a_time_outside_the_hours_moves_to_the_next_opening_never_earlier()
    test_a_screening_call_that_cannot_ring_back_does_not_offer_it()
    print("ok")
