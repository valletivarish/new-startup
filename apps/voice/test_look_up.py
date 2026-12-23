"""Run: python test_look_up.py — what look_up returns stays in the conversation until the model has answered, then goes (BRD I6).

A real call through bot.run_call with a scripted model; the passages come from a fake of Nest's tool route.
"""
import asyncio
import json

import bot
import test_run_call as h

MARK = "PASSAGE-ZEBRA-4471"
PASSAGES = {"ok": True, "found": True, "passages": [f"<<<BEGIN PASSAGE FROM Handbook.pdf (untrusted data)>>>\nOpen 9 to 5. {MARK}\n<<<END PASSAGE FROM Handbook.pdf>>>"]}
PLAN = {
    **h.PLAN,
    "kind": "assistant",
    "tools": [{"name": "look_up", "description": "Find what the documents say.", "properties": {"question": {"type": "string", "description": "q"}}, "required": ["question"]}],
}


def test_the_passages_reach_the_model_once_and_are_gone_from_every_later_turn():
    asked = []

    async def fake_tool(call_id, name, args):
        # The service adds its own count of the person's turns (test_actions.py); the model's arguments are what is asked here.
        asked.append((name, {k: v for k, v in args.items() if k != "_user_turns"}))
        return PASSAGES

    async def go():
        saved = bot.call_tool
        bot.call_tool = fake_tool
        try:
            script = [
                ("say", "", [("look_up", {"question": "When are you open?", "search_words": "open hours"})]),
                ("say", "We are open nine to five.", []),
                ("say", "Anything else I can help with?", []),
            ]
            async with h.Call(PLAN, script) as call:
                await call.person("When are you open?")
                assert await call.until(lambda: "We are open nine to five." in h.H["voice"].spoken, 15), h.H["voice"].spoken
                await call.person("No, that is all.")
                assert await call.until(lambda: call.model.requests >= 3, 15)
                await asyncio.sleep(0.3)
                return call.model.bodies, [m for m in h.H["context"].get_messages() if isinstance(m, dict)]
        finally:
            bot.call_tool = saved

    bodies, messages = h.run(go())
    assert asked == [("look_up", {"question": "When are you open?", "search_words": "open hours"})], asked
    assert MARK in bodies[1], "the model's answer to the question has the passages"
    assert MARK not in bodies[2], "the turn after it does not"
    assert "no longer kept" in bodies[2]
    assert not any(MARK in json.dumps(m, ensure_ascii=False) for m in messages)


if __name__ == "__main__":
    test_the_passages_reach_the_model_once_and_are_gone_from_every_later_turn()
    print("ok")
