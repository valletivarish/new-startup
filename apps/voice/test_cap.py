"""Run: python test_cap.py — VOICE_MAX_CALLS refuses one call too many (told why) without touching the live ones; an idle socket and a second stream for one call id are closed; stopping closes the pool."""
import asyncio
import concurrent.futures
import os
import time

os.environ["VOICE_INTERNAL_TOKEN"] = "tok-for-tests"

import bot  # noqa: E402
import server  # noqa: E402
import test_run_call as harness  # noqa: E402  (its fake voice and call harness)


class Socket:
    def __init__(self):
        self.closed = False

    async def accept(self):
        pass

    async def close(self):
        self.closed = True


def run_two_calls(limit):
    server.MAX_CALLS = limit
    ran, delivered, told = [], [], []

    async def parse(_ws):
        return "exotel", {"call_id": f"c{len(ran) + len(delivered)}", "stream_id": "s"}

    async def plan(call_id):
        return {"engine": "own_loop_elevenlabs_voice"}

    async def refuse(_ws, call_id, *_rest):
        told.append(call_id)

    async def call(ws, call_id, *_rest):
        ran.append(call_id)
        await asyncio.sleep(0.2)

    async def deliver(call_id, result):
        delivered.append((call_id, result["endedReason"]))

    server.parse_telephony_websocket, server.fetch_plan, server.run_call, server.deliver_result = parse, plan, call, deliver
    server.refuse_call = refuse

    async def both():
        first, second = Socket(), Socket()
        task = asyncio.create_task(server.phone_stream(first, "exotel"))
        await asyncio.sleep(0.05)  # the first call is live now
        await server.phone_stream(second, "exotel")
        await task
        return first, second

    return asyncio.run(both()), ran, delivered, told


def test_one_call_too_many_is_refused_and_reported():
    (first, second), ran, delivered, told = run_two_calls(1)
    assert ran == ["c0"] and first.closed  # the live call ran its course; the socket is closed after it
    assert second.closed and delivered == [("c1", "engine_error")]  # Nest hears the other one ended
    assert told == ["c1"]  # and the caller was told, not left in silence
    assert server._live_calls == 0 and not server._live_ids


def test_under_the_cap_both_run():
    (first, second), ran, delivered, told = run_two_calls(2)
    assert len(ran) == 2 and not delivered and not told and server._live_calls == 0


def test_calls_arriving_together_cannot_all_pass_the_cap_while_plans_load():
    server.MAX_CALLS = 1
    ran, told, ids = [], [], iter(["a", "b"])

    async def parse(_ws):
        return "exotel", {"call_id": next(ids), "stream_id": "s"}

    async def plan(call_id):
        await asyncio.sleep(0.2)  # a slow API: both calls are here before either plan is back
        return {"engine": "own_loop_elevenlabs_voice"}

    async def call(ws, call_id, *_rest):
        ran.append(call_id)

    async def refuse(_ws, call_id, *_rest):
        told.append(call_id)

    async def deliver(*_a):
        pass

    server.parse_telephony_websocket, server.fetch_plan, server.run_call = parse, plan, call
    server.refuse_call, server.deliver_result = refuse, deliver

    async def both():
        await asyncio.gather(server.phone_stream(Socket(), "exotel"), server.phone_stream(Socket(), "exotel"))

    asyncio.run(both())
    assert ran == ["a"] and told == ["b"]


def test_an_idle_socket_is_closed_after_the_handshake_time():
    async def never(_ws):
        await asyncio.sleep(60)

    server.parse_telephony_websocket, server.HANDSHAKE_SECS = never, 0.2
    ws = Socket()
    began = time.monotonic()
    asyncio.run(server.phone_stream(ws, "exotel"))
    assert ws.closed and time.monotonic() - began < 2 and server._live_calls == 0


def test_a_second_stream_for_a_live_call_id_is_closed_and_the_first_runs_on():
    server.MAX_CALLS = 5
    ran = []

    async def parse(_ws):
        return "exotel", {"call_id": "same", "stream_id": "s"}

    async def plan(_call_id):
        return {"engine": "own_loop_elevenlabs_voice"}

    async def call(ws, call_id, *_rest):
        ran.append(call_id)
        await asyncio.sleep(0.2)

    server.parse_telephony_websocket, server.fetch_plan, server.run_call = parse, plan, call

    async def both():
        first, second = Socket(), Socket()
        task = asyncio.create_task(server.phone_stream(first, "exotel"))
        await asyncio.sleep(0.05)
        await server.phone_stream(second, "exotel")
        assert second.closed and not first.closed  # the live one is untouched
        await task

    asyncio.run(both())
    assert ran == ["same"] and not server._live_ids


def test_a_call_that_crashes_frees_its_slot_and_closes_the_socket():
    async def parse(_ws):
        return "exotel", {"call_id": "boom", "stream_id": "s"}

    async def plan(_call_id):
        return {"engine": "own_loop_elevenlabs_voice"}

    async def call(*_a):
        raise RuntimeError("pipeline broke")

    server.parse_telephony_websocket, server.fetch_plan, server.run_call = parse, plan, call
    ws = Socket()
    try:
        asyncio.run(server.phone_stream(ws, "exotel"))
    except RuntimeError:
        pass
    assert ws.closed and server._live_calls == 0 and not server._live_ids


def test_a_refused_caller_hears_the_busy_line_in_their_language_over_the_real_transport():
    from fastapi import FastAPI, WebSocket
    from fastapi.testclient import TestClient

    saved = bot.build_tts
    bot.build_tts = lambda plan, lang: harness.fake_voice(plan, lang)
    app = FastAPI()

    @app.websocket("/v")
    async def v(ws: WebSocket):
        await ws.accept()
        await bot.refuse_call(ws, "c9", "s9", {"language": "hi"}, "exotel")  # the transport closes the stream itself

    try:
        sent = []
        try:
            with TestClient(app).websocket_connect("/v") as ws:
                try:
                    while True:
                        sent.append(ws.receive_text())
                except Exception:  # noqa: BLE001 — the stream ended
                    pass
        except concurrent.futures.CancelledError:  # the test client's own teardown race on a busy machine, not the code under test
            pass
    finally:
        bot.build_tts = saved
    assert harness.H["voice"].spoken == [harness.phrases.BUSY["hi"]], harness.H["voice"].spoken
    assert any('"media"' in m for m in sent), sent  # audio went down the phone line before it ended


def test_a_call_planned_for_30_seconds_ends_at_30_seconds_as_max_duration():
    # 30 is what the API's free-allowance code puts in maxCallSeconds when 30 s of test time are left (browser-test-call.test.ts).
    plan = {**harness.PLAN, "maxCallSeconds": 30}
    assert bot.max_call_seconds(plan) == 30

    async def go():
        async with harness.Call(plan, [("say", "Go on.", [])]) as call:
            began = harness.clock()
            assert await call.finished(30 + bot.HARD_STOP_GRACE_SECONDS)
            return harness.clock() - began, call.results

    took, results = harness.run(go())
    assert len(results) == 1 and results[0]["endedReason"] == "max_duration", results
    assert 29 < took < 36, took


def test_stopping_the_service_closes_the_shared_pool():
    async def stop():
        pool = bot.http_session()
        async with server.lifespan(server.app):
            assert not pool.closed
        return pool.closed

    bot._http = None
    assert asyncio.run(stop())


if __name__ == "__main__":
    test_one_call_too_many_is_refused_and_reported()
    test_under_the_cap_both_run()
    test_calls_arriving_together_cannot_all_pass_the_cap_while_plans_load()
    test_an_idle_socket_is_closed_after_the_handshake_time()
    test_a_second_stream_for_a_live_call_id_is_closed_and_the_first_runs_on()
    test_a_call_that_crashes_frees_its_slot_and_closes_the_socket()
    test_a_refused_caller_hears_the_busy_line_in_their_language_over_the_real_transport()
    test_a_call_planned_for_30_seconds_ends_at_30_seconds_as_max_duration()
    test_stopping_the_service_closes_the_shared_pool()
    print("ok")
