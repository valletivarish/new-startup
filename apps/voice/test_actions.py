"""Run: python test_actions.py — what the caller hears when a web action is slow or does not work (BRD 05 4.2).

A real call through bot.run_call with a scripted model; the action's answer comes from a fake of Nest's tool route.
"""
import asyncio
import json

import bot
import phrases
import test_run_call as h

PLAN = {
    **h.PLAN,
    "kind": "assistant",
    "tools": [{"name": "check_order", "description": "Look up an order.", "properties": {"orderNumber": {"type": "string", "description": "n"}}, "required": ["orderNumber"]}],
}
FAILED = {"ok": False, "failed": True, "spoken": {"kind": "failed", "line": None}, "say": "It did not work."}
UNSURE = {"ok": False, "unsure": True, "spoken": {"kind": "unsure", "line": "Custom line that must not be used"}, "say": "You do not know."}


def drive(answer, args, delay=0.0, until=lambda spoken: True):
    """One call in which the model uses check_order once; returns (what Nest was sent, what was spoken, the model's request bodies)."""
    asked = []

    async def fake_tool(call_id, name, a):
        asked.append((name, a))
        await asyncio.sleep(delay)
        return dict(answer)

    async def go():
        saved = bot.call_tool
        bot.call_tool = fake_tool
        try:
            script = [("say", "", [("check_order", args)]), ("say", "Let me take a message.", [])]
            async with h.Call(PLAN, script) as call:
                await call.person("Where is my order 1042?")
                assert await call.until(lambda: "Let me take a message." in h.H["voice"].spoken, 15), h.H["voice"].spoken
                return list(h.H["voice"].spoken), call.model.bodies
        finally:
            bot.call_tool = saved

    spoken, bodies = h.run(go())
    return asked, spoken, bodies


def test_a_failed_action_is_said_by_the_service_not_the_model():
    asked, spoken, bodies = drive(FAILED, {"orderNumber": "1042"})
    assert phrases.FAILED_ACTION["en"] in spoken, spoken
    assert spoken.index(phrases.FAILED_ACTION["en"]) < spoken.index("Let me take a message.")
    assert "spoken" not in bodies[1], "the model is told what was said, not given the line to say again"
    assert asked[0][0] == "check_order"


def test_a_company_line_is_used_for_a_failure_and_never_for_an_unknown_result():
    custom = {**FAILED, "spoken": {"kind": "failed", "line": "We could not look that up. A person will check."}}
    _, spoken, _ = drive(custom, {"orderNumber": "1042"})
    assert "We could not look that up. A person will check." in spoken
    _, spoken, _ = drive(UNSURE, {"orderNumber": "1042"})
    assert phrases.UNSURE_ACTION["en"] in spoken and "Custom line that must not be used" not in spoken


def test_a_success_says_nothing_extra():
    _, spoken, _ = drive({"ok": True, "result": "shipped", "say": "Tell them."}, {"orderNumber": "1042"})
    assert phrases.FAILED_ACTION["en"] not in spoken and phrases.UNSURE_ACTION["en"] not in spoken


def test_the_count_of_the_persons_turns_is_set_by_the_service_whatever_the_model_sends():
    asked, _, _ = drive({"ok": True, "result": "x"}, {"orderNumber": "1042", "_user_turns": 99})
    assert asked[0][1]["_user_turns"] == 1, asked  # one person turn so far, not the model's 99
    assert asked[0][1]["orderNumber"] == "1042"


def test_a_slow_action_gets_one_holding_line():
    _, spoken, _ = drive({"ok": True, "result": "x"}, {"orderNumber": "1042"}, delay=2.4)
    assert spoken.count(phrases.HOLD_ON["en"]) == 1, spoken


def test_every_language_has_both_lines():
    assert phrases.action_line({"kind": "failed", "line": ""}, "ta") == phrases.FAILED_ACTION["ta"]
    assert phrases.action_line({"kind": "unsure"}, "hi") == phrases.UNSURE_ACTION["hi"]
    assert phrases.action_line({"kind": "failed", "line": "x" * 300}, "en") == "x" * 200


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("ok")
