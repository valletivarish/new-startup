"""Run: python test_wrap_up.py — at an assistant's call length it wraps up politely; 30 seconds later the line is cut (BRD C13).

Real calls through bot.run_call (see test_run_call.py); the wrap-up waits are shortened so the test is quick.
"""
import asyncio

import bot
import phrases
import test_run_call as h

PLAN = {**h.PLAN, "kind": "assistant", "maxCallSeconds": 2}
SHORT = {"WRAP_UP_SECONDS": 5, "WRAP_UP_ASK_SECONDS": 2}


def with_short_waits(go):
    saved = {k: getattr(bot, k) for k in SHORT}
    for k, v in SHORT.items():
        setattr(bot, k, v)
    try:
        return h.run(go())
    finally:
        for k, v in saved.items():
            setattr(bot, k, v)


def test_the_model_is_asked_to_wrap_up_at_the_limit_and_hangs_up_itself_before_the_cut():
    async def go():
        script = [("say", "I have to end the call now. Goodbye!", [("end_call", {"reason": "completed"})])]
        async with h.Call(PLAN, script) as call:
            began = h.clock()
            assert await call.finished(PLAN["maxCallSeconds"] + 6)
            return h.clock() - began, h.H["voice"].spoken, call.results, call.model.bodies

    took, spoken, results, bodies = with_short_waits(go)
    assert "time for this call is up" in bodies[0], bodies
    assert " ".join(spoken) == "I have to end the call now. Goodbye!", spoken
    assert results[0]["endedReason"] == "max_duration" and took < 2 + 5 + 2, (took, results)


def test_a_model_that_says_nothing_gets_our_own_time_up_line_then_the_call_ends():
    async def go():
        async with h.Call(PLAN, [("hang",)]) as call:
            assert await call.finished(PLAN["maxCallSeconds"] + 12)
            return h.H["voice"].spoken, call.results

    spoken, results = with_short_waits(go)
    assert spoken[-1] == phrases.GOODBYE_TIME_ASSISTANT["en"], spoken
    assert results[0]["endedReason"] == "max_duration"


def test_a_model_that_talks_on_without_hanging_up_is_cut_the_wrap_up_time_after_the_limit():
    async def go():
        async with h.Call(PLAN, [("say", "One more thing.", [])]) as call:
            began = h.clock()
            assert await call.finished(PLAN["maxCallSeconds"] + bot.WRAP_UP_SECONDS + bot.FORCE_END_SECS + 8)
            return h.clock() - began, call.results

    took, results = with_short_waits(go)
    assert results[0]["endedReason"] == "max_duration"
    assert 2 + 5 - 1 < took < 2 + 5 + bot.FORCE_END_SECS + 4, took


def test_an_unasked_required_question_does_not_stop_the_wrap_up_hang_up():
    plan = {**PLAN, "questions": [{"id": "a", "label": "Notice period?"}]}

    async def go():
        script = [("say", "Sorry, I must go. Goodbye!", [("end_call", {"reason": "completed"})])]
        async with h.Call(plan, script) as call:
            assert await call.finished(PLAN["maxCallSeconds"] + 6)
            return call.results, call.model.requests

    results, asked = with_short_waits(go)
    assert results[0]["endedReason"] == "max_duration" and asked == 1, (results, asked)


def test_the_websites_demo_wraps_up_though_it_is_a_hiring_call():
    assert bot.wraps_up({"kind": "screening", "mainVoiceOnly": True})
    assert bot.wraps_up({"kind": "assistant"}) and bot.wraps_up({"kind": "receptionist"})
    assert not bot.wraps_up({"kind": "screening"})  # a customer's hiring call keeps its own ending


if __name__ == "__main__":
    test_the_model_is_asked_to_wrap_up_at_the_limit_and_hangs_up_itself_before_the_cut()
    test_a_model_that_says_nothing_gets_our_own_time_up_line_then_the_call_ends()
    test_a_model_that_talks_on_without_hanging_up_is_cut_the_wrap_up_time_after_the_limit()
    test_an_unasked_required_question_does_not_stop_the_wrap_up_hang_up()
    test_the_websites_demo_wraps_up_though_it_is_a_hiring_call()
    print("ok")
