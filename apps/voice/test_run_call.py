"""Run: python test_run_call.py — whole calls through bot.run_call, in a real Pipecat pipeline.

Only the edges are fake: the phone transport, the listener, the voice (records the lines it is given) and a
model server on localhost (scripted replies, errors, or silence). Everything between is the real code.
"""
import asyncio
import json
import os

os.environ.setdefault("DEEPGRAM_API_KEY", "test")
os.environ["GEMINI_API_KEY"] = "test"
os.environ.pop("GEMINI_MODEL", None)  # the two models must differ, whatever this machine is set to

from aiohttp import web
from pipecat.frames.frames import LLMRunFrame, TTSAudioRawFrame
from pipecat.processors.frame_processor import FrameProcessor
from pipecat.services.sarvam.tts import SarvamHttpTTSService

import bot
import failover as fo
import phrases

H = {}  # the live pieces of the call being run


class Pass(FrameProcessor):
    async def process_frame(self, frame, direction):
        await super().process_frame(frame, direction)
        await self.push_frame(frame, direction)


class FakeTransport:
    def __init__(self, **_kw):
        self.handlers = {}
        self._in, self._out = Pass(), Pass()
        H["transport"] = self

    def input(self):
        return self._in

    def output(self):
        return self._out

    def event_handler(self, name):
        def register(fn):
            self.handlers[name] = fn
            return fn

        return register


class Unauthorized(Exception):
    status = 401  # the shape Pipecat reads an HTTP status from


class _Sim(SarvamHttpTTSService):
    refused = False  # the supplier answers every line with 401 (a rejected key)
    broken = False  # the supplier answers every line with a plain 500

    async def run_tts(self, text, context_id):
        self.spoken.append(text)
        if self.refused:
            raise Unauthorized("401 Unauthorized")
        if self.broken:
            raise Exception("500 internal")
        await asyncio.sleep(self.delay)
        yield TTSAudioRawFrame(b"\x01\x00" * 160, self.sample_rate, 1, context_id=context_id)


class FakeVoice(fo.Watched, _Sim):
    spoken: list
    delay = 0.05


def fake_voice(plan, lang):
    v = new_voice()
    H["voice"] = v
    return v


def new_voice():
    v = FakeVoice(api_key="x", aiohttp_session=None, settings=SarvamHttpTTSService.Settings(model="bulbul:v3", voice="shubh", language="en-IN"))
    v.spoken = []
    return v


class Recorder:
    """Keeps the live context, worker, aggregators and model switcher of the call."""

    def __init__(self):
        for name, key in (("LLMContext", "context"), ("PipelineWorker", "worker"), ("LLMContextAggregatorPair", "pair"), ("LLMSwitcher", "llm")):
            base = getattr(bot, name)

            def make(base=base, key=key):
                class Spy(base):
                    def __init__(self, *a, **k):
                        super().__init__(*a, **k)
                        H[key] = self

                return Spy

            setattr(bot, name, make())


class FakeGemini:
    """A model server. Each request takes the next step of the script (the last one repeats):
    ("503",) or ("429",) an error, ("hang",) never answers, ("say", text, [(tool, args)]) a streamed reply,
    ("main hangs", text, []) only the second model answers."""

    def __init__(self, script):
        self.script, self.requests, self.asked, self.bodies = list(script), 0, [], []

    async def handle(self, request):
        self.bodies.append(await request.text())  # what the model was sent, to see what each turn carried
        step = self.script[min(self.requests, len(self.script) - 1)]
        self.requests += 1
        self.asked.append("second" if "lite" in request.path else "main")
        if step[0] == "main hangs" and self.asked[-1] == "main":
            await asyncio.sleep(120)
        if step[0] == "503":
            return web.json_response({"error": {"code": 503, "message": "overloaded", "status": "UNAVAILABLE"}}, status=503)
        if step[0] == "429":
            return web.json_response({"error": {"code": 429, "message": "quota", "status": "RESOURCE_EXHAUSTED"}}, status=429)
        if step[0] == "hang":
            await asyncio.sleep(120)
        parts = ([{"text": step[1]}] if step[1] else []) + [{"functionCall": {"name": n, "args": a}} for n, a in step[2]]
        chunk = {
            "candidates": [{"content": {"role": "model", "parts": parts}, "finishReason": "STOP"}],
            "usageMetadata": {"promptTokenCount": 10, "candidatesTokenCount": 5, "totalTokenCount": 15},
        }
        resp = web.StreamResponse(headers={"Content-Type": "text/event-stream"})
        await resp.prepare(request)
        await resp.write(f"data: {json.dumps(chunk)}\r\n\r\n".encode())
        return resp


class Call:
    """One call, started and driven from the test: `await call.person("...")` is a turn from the caller."""

    def __init__(self, plan, script, backup_voice=None):
        self.plan, self.model, self.results, self.backup = plan, FakeGemini(script), [], backup_voice

    async def __aenter__(self):
        app = web.Application()
        app.router.add_route("*", "/{tail:.*}", self.model.handle)
        self.runner = web.AppRunner(app, shutdown_timeout=0.1)  # do not wait for the replies that hang
        await self.runner.setup()
        site = web.TCPSite(self.runner, "127.0.0.1", 0)
        await site.start()
        os.environ["GEMINI_BASE_URL"] = f"http://127.0.0.1:{site._server.sockets[0].getsockname()[1]}"
        H.clear()
        self.saved = {n: getattr(bot, n) for n in ("FastAPIWebsocketTransport", "build_stt", "build_backup_stt", "build_tts", "build_backup_tts", "deliver_result", "LLMContext", "PipelineWorker", "LLMContextAggregatorPair", "LLMSwitcher")}
        bot.FastAPIWebsocketTransport = FakeTransport
        def listener(plan, lang):
            H["listener"] = Pass()
            return H["listener"]

        bot.build_stt = listener
        bot.build_backup_stt = lambda plan, lang: None
        bot.build_tts = fake_voice
        bot.build_backup_tts = lambda plan, lang: self.backup

        async def keep(call_id, result):
            self.results.append(result)

        bot.deliver_result = keep
        Recorder()
        self.task = asyncio.create_task(bot.run_call(None, "c1", "s1", self.plan))
        while "worker" not in H or "transport" not in H:
            await asyncio.sleep(0.05)
        await asyncio.sleep(1.0)  # the pipeline is up
        await H["transport"].handlers["on_client_connected"](H["transport"], None)
        return self

    async def person(self, text):
        H["context"].add_message({"role": "user", "content": text})
        user = H["pair"].user()
        await user._call_event_handler("on_user_turn_started", user, None)
        await H["worker"].queue_frame(LLMRunFrame())

    async def until(self, cond, secs):
        for _ in range(int(secs / 0.1)):
            if cond():
                return True
            await asyncio.sleep(0.1)
        return False

    async def finished(self, secs):
        return await self.until(self.task.done, secs)

    async def __aexit__(self, *_):
        if not self.task.done():
            await H["transport"].handlers["on_client_disconnected"](H["transport"], None)
            await asyncio.wait({self.task}, timeout=10)
        self.task.cancel()
        for name, value in self.saved.items():
            setattr(bot, name, value)
        await self.runner.cleanup()


def run(coro):
    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(coro)
    finally:
        # A pipeline let go while stuck (call-hard-stop) still has tasks: let them end before the loop closes.
        left = asyncio.all_tasks(loop)
        for task in left:
            task.cancel()
        if left:
            loop.run_until_complete(asyncio.wait(left))
        loop.close()


PLAN = {"engine": "own_loop_sarvam_voice", "language": "en", "prompt": "Screen for Java.", "firstMessage": "", "kind": "screening"}
APOLOGY = phrases.APOLOGY["en"]


async def both_models_fail(step):
    async with Call(PLAN, [step]) as call:
        await call.person("Hello?")
        # First failure: tried again, then the caller is asked to repeat.
        assert await call.until(lambda: phrases.LINE_DROPPED["en"] in H["voice"].spoken, 40), H["voice"].spoken
        await call.person("Hello, can you hear me?")
        assert await call.finished(40), H["voice"].spoken
        return H["voice"].spoken, call.results


def test_both_models_answering_503_end_the_call_with_the_apology_as_engine_error():
    spoken, results = run(both_models_fail(("503",)))
    assert spoken[-1] == APOLOGY and spoken.count(APOLOGY) == 1, spoken
    assert len(results) == 1 and results[0]["endedReason"] == "engine_error"


def test_both_models_stalling_end_the_call_with_the_apology_as_engine_error():
    spoken, results = run(both_models_fail(("hang",)))
    assert spoken[-1] == APOLOGY and spoken.count(APOLOGY) == 1, spoken
    assert len(results) == 1 and results[0]["endedReason"] == "engine_error"


def test_a_stalling_model_is_covered_by_the_second_one_for_that_reply_only():
    async def go():
        script = [("main hangs", "Could you say more?", []), ("main hangs", "Could you say more?", []), ("say", "Thanks for that.", [])]
        async with Call(PLAN, script) as call:
            began = asyncio.get_running_loop().time()
            await call.person("I led a team of five.")
            assert await call.until(lambda: H["voice"].spoken, 10)
            waited = asyncio.get_running_loop().time() - began
            await call.person("We shipped in two phases.")
            assert await call.until(lambda: len(H["voice"].spoken) > 1, 10)
            return waited, H["voice"].spoken, call.model.asked

    waited, spoken, asked = run(go())
    assert waited < bot.STALL_SECS + 1, waited  # 6.5 s before
    assert spoken == ["Could you say more?", "Thanks for that."], spoken  # said once, whoever else answers late
    assert asked == ["main", "second", "main"], asked


GOODBYE = "Thank you, goodbye."


def test_a_goodbye_and_end_call_in_one_turn_give_exactly_one_goodbye_then_end():
    async def go():
        script = [("say", GOODBYE, [("end_call", {"reason": "completed"})])]
        async with Call(PLAN, script) as call:
            await call.person("Yes, fifteen lakh.")
            assert await call.finished(15)
            return H["voice"].spoken, call.results, call.model.requests

    spoken, results, asked = run(go())
    assert spoken == [GOODBYE], spoken  # ours only: not said again, no canned closing line on top
    assert len(results) == 1 and results[0]["endedReason"] == "completed" and asked == 1


def test_end_call_with_a_listed_question_still_unasked_is_refused_and_the_call_goes_on():
    plan = {**PLAN, "questions": [{"id": "a", "label": "Notice period?"}, {"id": "b", "label": "Expected CTC?"}]}
    ask = "And what is your expected CTC?"
    script = [
        ("say", GOODBYE, [("end_call", {"reason": "completed", "covered": ["1"]})]),  # question 2 not asked
        ("say", ask, []),
    ]

    async def go():
        async with Call(plan, script) as call:
            await call.person("Thirty days.")
            assert await call.until(lambda: ask in H["voice"].spoken, 15), H["voice"].spoken
            await asyncio.sleep(1.0)
            alive = not call.task.done()
            return alive, call.results, call.model.requests

    alive, results, asked = run(go())
    assert alive and asked == 2, (alive, asked)  # refused, the model was asked again, the call did not end
    assert len(results) == 1 and results[0]["endedReason"] != "completed", results  # ended only when the line dropped


def test_the_website_demo_says_its_waiting_line_at_once_then_calls_about_the_job_that_was_made_up():
    line = "Sure, give me a second to set that up."
    opening = "Hi, I'm calling from the City Foods hiring team about your application."
    tool = {"name": "set_up_job", "description": "Makes up the job.", "properties": {"job": {"type": "string"}}, "required": ["job"], "holdLine": line}
    plan = {**PLAN, "mainVoiceOnly": True, "tools": [tool]}
    asked = []

    async def slow_tool(call_id, name, args):
        asked.append((name, args["job"]))
        await asyncio.sleep(1.5)
        asked.append(list(H["voice"].spoken))
        return {"ok": True, "job": "Store Manager", "city": "Kochi"}

    async def go():
        real, bot.call_tool = bot.call_tool, slow_tool
        try:
            async with Call(plan, [("say", "", [("set_up_job", {"job": "store manager"})]), ("say", opening, [])]) as call:
                await call.person("Store manager.")
                assert await call.until(lambda: opening in H["voice"].spoken, 15), H["voice"].spoken
                return H["voice"].spoken, call.model.bodies[-1]
        finally:
            bot.call_tool = real

    spoken, sent = run(go())
    assert asked == [("set_up_job", "store manager"), [line]], asked  # said while the job was still being made up
    assert spoken == [line, opening], spoken
    assert "Kochi" in sent


def test_a_supplier_failure_after_the_call_is_done_does_not_make_it_an_engine_error():
    async def go():
        script = [("say", GOODBYE, [("end_call", {"reason": "completed"})])]
        async with Call(PLAN, script) as call:
            H["voice"].delay = 3.0  # the goodbye is still playing
            await call.person("Yes, fifteen lakh.")
            assert await call.until(lambda: H["voice"].spoken, 10)
            dead = H["llm"].llms[0]  # a model that can never work again, found out late
            await dead.set_usable(False)
            from pipecat.frames.frames import ErrorFrame

            await H["llm"].strategy._call_event_handler("on_exhausted", dead, ErrorFrame(error="gone"))
            assert await call.finished(15)
            return H["voice"].spoken, call.results

    spoken, results = run(go())
    assert results[0]["endedReason"] == "completed" and APOLOGY not in spoken, (results, spoken)


# The longest a caller waits, after a supplier is gone for good, until the call has ended and its result is saved:
# the apology (cut off after 15 s if the voice is the dead part) plus a little to wind the pipeline down.
END_WITHIN_SECS = 20
# The longest the person waits, after speaking, for a failing model to be answered with the spoken line. Measured
# 22 Dec: 6.5 to 9.8 s when the model answers 429 (three tries each on two models, three rounds), 15.7 s when it
# never answers (a first word is waited for 4 s per round: bot.FIRST_WORD_SECS). launch-gaps.md asks for about 8 s.
LINE_DROPPED_429_SECS = 12
LINE_DROPPED_HANG_SECS = 20


def clock():
    return asyncio.get_running_loop().time()


def test_a_listener_that_can_never_hear_again_ends_the_call_with_the_apology_as_engine_error():
    from pipecat.utils.errors import ErrorCategory

    async def go():
        async with Call(PLAN, [("say", "Hello.", [])]) as call:
            began = clock()
            await H["listener"].push_error("key rejected", category=ErrorCategory.AUTHENTICATION)
            assert await call.finished(END_WITHIN_SECS), H["voice"].spoken
            return clock() - began, H["voice"].spoken, call.results

    took, spoken, results = run(go())
    assert spoken == [APOLOGY], spoken
    assert len(results) == 1 and results[0]["endedReason"] == "engine_error"
    assert took < END_WITHIN_SECS, took


def test_a_voice_refused_with_401_and_no_backup_still_ends_as_engine_error_with_the_result_saved():
    async def go():
        async with Call(PLAN, [("say", "Hello there.", [])]) as call:
            H["voice"].refused = True
            began = clock()
            await call.person("Hello?")
            assert await call.finished(END_WITHIN_SECS), H["voice"].spoken
            return clock() - began, call.results

    took, results = run(go())
    assert len(results) == 1 and results[0]["endedReason"] == "engine_error", results
    assert took < END_WITHIN_SECS, took  # nobody can be told with the only voice gone; the result still is saved


def test_the_website_demo_ends_at_once_instead_of_going_on_in_the_backup_voice():
    async def go():
        backup = new_voice()
        async with Call({**PLAN, "kind": "assistant", "mainVoiceOnly": True}, [("say", "Hello there.", [])], backup_voice=backup) as call:
            H["voice"].refused = True
            began = clock()
            await call.person("Hello?")
            assert await call.finished(END_WITHIN_SECS), H["voice"].spoken
            return clock() - began, backup.spoken, call.results

    took, spoken, results = run(go())
    assert spoken == [] and took < END_WITHIN_SECS, (spoken, took)
    assert results[0]["endedReason"] == "engine_error" and results[0]["failedSuppliers"] == ["speaking"], results


def test_the_website_demo_ends_at_once_when_its_only_voice_keeps_failing_with_a_server_error():
    async def go():
        async with Call({**PLAN, "kind": "assistant", "mainVoiceOnly": True}, [("say", "Hello there.", [])]) as call:
            H["voice"].broken = True
            began = clock()
            await call.person("Hello?")
            assert await call.finished(END_WITHIN_SECS), H["voice"].spoken
            return clock() - began, call.results

    took, results = run(go())
    assert took < END_WITHIN_SECS, took
    assert results[0]["endedReason"] == "engine_error" and results[0]["failedSuppliers"] == ["speaking"], results


def test_a_voice_refused_with_401_hands_the_line_to_the_backup_and_the_call_goes_on():
    async def go():
        backup = new_voice()
        async with Call(PLAN, [("say", "Hello there.", [])], backup_voice=backup) as call:
            H["voice"].refused = True
            await call.person("Hello?")
            assert await call.until(lambda: backup.spoken, 10), backup.spoken
            alive = not call.task.done()
            return alive, backup.spoken

    alive, spoken = run(go())
    assert alive and spoken == ["Hello there."], spoken


def test_a_model_answering_429_for_ever_gets_the_line_dropped_line_in_time_then_the_apology_as_engine_error():
    async def go():
        async with Call(PLAN, [("429",)]) as call:
            await call.person("Hello?")
            assert await call.until(lambda: phrases.LINE_DROPPED["en"] in H["voice"].spoken, LINE_DROPPED_429_SECS)
            await call.person("Hello, can you hear me?")
            assert await call.finished(END_WITHIN_SECS + LINE_DROPPED_429_SECS), H["voice"].spoken
            return H["voice"].spoken, call.results

    spoken, results = run(go())
    assert spoken[-1] == APOLOGY and len(results) == 1 and results[0]["endedReason"] == "engine_error"


def test_a_model_that_never_answers_gets_the_line_dropped_line_in_time():
    async def go():
        async with Call(PLAN, [("hang",)]) as call:
            await call.person("Hello?")
            assert await call.until(lambda: phrases.LINE_DROPPED["en"] in H["voice"].spoken, LINE_DROPPED_HANG_SECS)
            return call.model.requests

    assert run(go()) >= 2  # it was asked again, by the second model too



def test_end_call_straight_after_the_last_answer_with_no_goodbye_gets_exactly_one_closing_line():
    async def go():
        async with Call(PLAN, [("say", "", [("end_call", {"reason": "completed"})])]) as call:
            await call.person("Yes, fifteen lakh.")
            assert await call.finished(15)
            return H["voice"].spoken, call.results

    spoken, results = run(go())
    assert spoken == [phrases.GOODBYE_DONE["en"]], spoken  # ours, once: the model said nothing of its own
    assert len(results) == 1 and results[0]["endedReason"] == "completed"


def test_end_call_is_not_refused_when_every_question_was_asked():
    plan = {**PLAN, "questions": [{"id": "a", "label": "Notice period?"}, {"id": "b", "label": "Expected CTC?"}]}
    asks = ["What is your notice period?", "And what is your expected CTC?"]
    script = [("say", asks[0], []), ("say", asks[1], []), ("say", GOODBYE, [("end_call", {"reason": "completed", "covered": ["1", "2"]})])]

    async def go():
        async with Call(plan, script) as call:
            for answer, said in (("Hello.", 1), ("Thirty days.", 2), ("Fifteen lakh.", 3)):
                await call.person(answer)
                assert await call.until(lambda: len(H["voice"].spoken) >= said or call.task.done(), 10)
            assert await call.finished(15)
            return H["voice"].spoken, call.results, call.model.requests

    spoken, results, asked = run(go())
    assert spoken == [*asks, GOODBYE], spoken
    assert results[0]["endedReason"] == "completed" and asked == 3, (results, asked)  # not refused: no extra request


# A voice that takes a line and never plays it, and never gives up either.
def stuck_voice(call):
    H["voice"].delay = 120
    H["voice"].hear_secs = 1000


CAP_SECS = 5


def test_a_stuck_voice_cannot_keep_the_call_open_past_the_cap_plus_the_grace_and_it_ends_as_max_duration():
    async def go():
        async with Call({**PLAN, "maxCallSeconds": CAP_SECS}, [("say", "Go on.", [])]) as call:
            stuck_voice(call)
            began = clock()
            assert await call.finished(CAP_SECS + bot.HARD_STOP_GRACE_SECONDS + bot.FORCE_END_SECS + 10)
            return clock() - began, call.results

    took, results = run(go())
    assert len(results) == 1 and results[0]["endedReason"] == "max_duration", results
    # The cut comes the grace after the cap; a pipeline stuck behind the voice gets FORCE_END_SECS to stop, then is let go.
    assert CAP_SECS + bot.HARD_STOP_GRACE_SECONDS - 1.5 < took < CAP_SECS + bot.HARD_STOP_GRACE_SECONDS + bot.FORCE_END_SECS + 5, took


def test_a_late_end_call_leaves_max_duration_as_the_reason():
    async def go():
        async with Call({**PLAN, "maxCallSeconds": 3}, [("say", "", [("end_call", {"reason": "completed"})])]) as call:
            stuck_voice(call)
            await asyncio.sleep(4)  # past the cap: the time-up line is queued behind the stuck voice
            await call.person("One more thing.")
            assert await call.finished(bot.HARD_STOP_GRACE_SECONDS + bot.FORCE_END_SECS + 10)
            return call.results

    results = run(go())
    assert len(results) == 1 and results[0]["endedReason"] == "max_duration", results


def test_a_cap_that_is_not_a_number_still_caps_the_call():
    assert bot.max_call_seconds({"maxCallSeconds": "soon"}) == bot.DEFAULT_MAX_CALL_SECONDS
    assert bot.max_call_seconds({"maxCallSeconds": None}) == bot.DEFAULT_MAX_CALL_SECONDS
    assert bot.max_call_seconds({"maxCallSeconds": float("inf")}) == bot.DEFAULT_MAX_CALL_SECONDS



def test_a_refused_call_whose_voice_cannot_be_built_ends_without_raising():
    saved = bot.build_tts

    def broken(plan, lang):
        raise KeyError("SARVAM_API_KEY")

    bot.build_tts = broken
    try:
        run(bot.refuse_call(None, "c9", "s9", {"language": "en"}, "exotel"))
    finally:
        bot.build_tts = saved



def test_every_log_line_of_a_call_has_its_id_and_an_engine_error_and_a_backup_switch_are_one_error_line_each():
    from loguru import logger

    lines = []
    sink = logger.add(lambda m: lines.append((m.record["level"].name, m.record["extra"].get("call_id"), m.record["message"])))

    async def go():
        backup = new_voice()
        async with Call(PLAN, [("say", "Hello there.", [])], backup_voice=backup) as call:
            H["voice"].refused = True
            await call.person("Hello?")
            assert await call.until(lambda: backup.spoken, 10)
            backup.refused = True  # now the last voice goes too
            await call.person("Hello again?")
            assert await call.finished(END_WITHIN_SECS + 10)
            return call.results

    try:
        results = run(go())
    finally:
        logger.remove(sink)
    mine = [x for x in lines if x[1] == "c1"]
    assert all(call_id == "c1" for level, call_id, _ in lines if level == "ERROR"), [x for x in lines if x[0] == "ERROR"]
    switched = [m for level, _, m in mine if level == "ERROR" and "moved to backup" in m]
    assert len(switched) == 1 and "voice supplier" in switched[0] and "401" in switched[0], switched
    ended = [m for level, _, m in mine if level == "ERROR" and m.startswith("call ended as engine_error")]
    assert len(ended) == 1, ended
    assert results[0]["failedSuppliers"] == ["speaking"], results  # Nest alerts the admins and drops the premium rate


if __name__ == "__main__":
    test_a_goodbye_and_end_call_in_one_turn_give_exactly_one_goodbye_then_end()
    test_end_call_with_a_listed_question_still_unasked_is_refused_and_the_call_goes_on()
    test_a_supplier_failure_after_the_call_is_done_does_not_make_it_an_engine_error()
    test_both_models_answering_503_end_the_call_with_the_apology_as_engine_error()
    test_both_models_stalling_end_the_call_with_the_apology_as_engine_error()
    test_a_stalling_model_is_covered_by_the_second_one_for_that_reply_only()
    test_a_listener_that_can_never_hear_again_ends_the_call_with_the_apology_as_engine_error()
    test_a_voice_refused_with_401_and_no_backup_still_ends_as_engine_error_with_the_result_saved()
    test_the_website_demo_ends_at_once_when_its_only_voice_keeps_failing_with_a_server_error()
    test_the_website_demo_says_its_waiting_line_at_once_then_calls_about_the_job_that_was_made_up()
    test_a_voice_refused_with_401_hands_the_line_to_the_backup_and_the_call_goes_on()
    test_a_model_answering_429_for_ever_gets_the_line_dropped_line_in_time_then_the_apology_as_engine_error()
    test_a_model_that_never_answers_gets_the_line_dropped_line_in_time()
    test_end_call_straight_after_the_last_answer_with_no_goodbye_gets_exactly_one_closing_line()
    test_end_call_is_not_refused_when_every_question_was_asked()
    test_a_stuck_voice_cannot_keep_the_call_open_past_the_cap_plus_the_grace_and_it_ends_as_max_duration()
    test_a_late_end_call_leaves_max_duration_as_the_reason()
    test_a_cap_that_is_not_a_number_still_caps_the_call()
    test_a_refused_call_whose_voice_cannot_be_built_ends_without_raising()
    test_every_log_line_of_a_call_has_its_id_and_an_engine_error_and_a_backup_switch_are_one_error_line_each()
    print("ok")
