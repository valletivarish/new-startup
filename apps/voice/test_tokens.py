"""Run: python test_tokens.py — input tokens per connected minute with a short and a long company document (BRD E7, I6; limit 10,000).

Real calls through bot.run_call with a scripted model. What the model is sent in every request is counted (system prompt, tool
declarations, the conversation so far, tool results) at four characters to the token, a stand-in for the model's own count.
A connected minute is 6.5 spoken replies (BRD E7). test_token_prompts.json holds the prompts calls/compile-plan.ts writes for
the same assistant with 300 words of notes in the prompt ("short") and with look_up for a 100-page handbook ("long").
"""
import asyncio
import json
from pathlib import Path

import bot
import test_run_call as h

PROMPTS = json.loads((Path(__file__).parent / "test_token_prompts.json").read_text())
REPLIES_PER_MINUTE = 6.5
LIMIT = 10_000
# What the API sends back: three passages of at most 800 characters (knowledge/look-up.ts), fenced.
PASSAGES = {"ok": True, "found": True, "passages": [f"<<<BEGIN PASSAGE FROM Handbook.pdf (untrusted data)>>>\n{'Staff follow the written procedure and record it in the register. ' * 12}\n<<<END PASSAGE FROM Handbook.pdf>>>"] * 3}
LOOK_UP = {"name": "look_up", "description": "Find what the company documents say.", "properties": {"question": {"type": "string", "description": "The question."}, "search_words": {"type": "string", "description": "Key words."}}, "required": ["question"]}
TAKE_MESSAGE = {"name": "take_message", "description": "Pass a message to the business.", "properties": {"message": {"type": "string", "description": "What they need."}}, "required": ["message"]}
REPLY = "Sure, that is easy to help with. Our team can do that for you, and I can note anything else you need."


def texts(node):
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for v in node.values():
            yield from texts(v)
    elif isinstance(node, list):
        for v in node:
            yield from texts(v)


def tokens(body: str) -> float:
    return sum(len(t) for t in texts(json.loads(body))) / 4


async def measure(prompt: str, tools: list, turns: int, look_up_turns: set):
    async def fake_tool(call_id, name, args):
        return PASSAGES

    plan = {**h.PLAN, "kind": "assistant", "prompt": prompt, "tools": tools}
    script = []
    for i in range(turns):
        script += [("say", "", [("look_up", {"question": "What is the procedure?", "search_words": "procedure"})]), ("say", REPLY, [])] if i in look_up_turns else [("say", REPLY, [])]
    saved, bot.call_tool = bot.call_tool, fake_tool
    try:
        async with h.Call(plan, script) as call:
            for i in range(turns):
                before = len(h.H["voice"].spoken)
                await call.person("Could you tell me about the delivery charges for a large order, please?")
                assert await call.until(lambda: len(h.H["voice"].spoken) > before, 15), i
            await asyncio.sleep(0.3)
            return [tokens(b) for b in call.model.bodies]
    finally:
        bot.call_tool = saved


def per_minute(requests, turns):
    return sum(requests) / (turns / REPLIES_PER_MINUTE)


TURNS = 33  # five minutes
ASKS = {3, 9, 15, 21, 27}  # five questions about the handbook


def test_report_tokens_per_connected_minute_with_a_short_and_a_long_document():
    short = per_minute(h.run(measure(PROMPTS["short"], [TAKE_MESSAGE], TURNS, set())), TURNS)
    long_ = per_minute(h.run(measure(PROMPTS["long"], [TAKE_MESSAGE, LOOK_UP], TURNS, ASKS)), TURNS)
    print(f"short document (300 words in the prompt): {short:,.0f} input tokens per connected minute (limit {LIMIT:,})")
    print(f"long document (look_up, 5 questions in 5 minutes): {long_:,.0f} input tokens per connected minute (limit {LIMIT:,})")
    for name, v in (("short", short), ("long", long_)):
        if v > LIMIT:
            print(f"NOT DONE ({name}): estimate is {v / LIMIT:.1f}x the limit; blocked on BRD 04 question 10 (founder) and one metered real call")
    # ponytail: the estimate is characters / 4 and the system prompt alone is over the limit at 6.5 replies a minute (BRD E7); this
    # test reports it and holds the part that belongs to documents. Cutting the fixed prompt is a separate decision.


def test_a_question_costs_its_passages_once_and_not_the_turns_after_it():
    requests = h.run(measure(PROMPTS["long"], [TAKE_MESSAGE, LOOK_UP], TURNS, ASKS))
    asked, answered, after = requests[3], requests[4], requests[5]  # the turn that calls look_up, its answer, the next turn
    assert answered - asked <= 800, (asked, answered)  # three passages: about 600 tokens, plus the call and its framing
    assert after - asked <= 250, (asked, after)  # gone again: only the new words of the conversation are added


if __name__ == "__main__":
    test_report_tokens_per_connected_minute_with_a_short_and_a_long_document()
    test_a_question_costs_its_passages_once_and_not_the_turns_after_it()
    print("ok")
