"""apps/voice — our own voice loop. The carrier opens a media stream per answered call.

    GET /health          liveness
    WS  /voice/{line}    carrier media stream, one route per entry in lines.LINES
                         (exotel, plivo; Caddy routes /voice/* here)
    POST /internal/test-call   Nest only (x-voice-token): ring the fake line for a test call
"""

from __future__ import annotations

import asyncio
import hmac
import os
import sys
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, Header, HTTPException, WebSocket
from loguru import logger
from pipecat.runner.utils import parse_telephony_websocket
from pydantic import BaseModel, Field

from bot import call_language, close_http, refuse_call, run_call
from lines import LINES
from meter import CallMeter
from nest import TOKEN, deliver_result, fetch_plan, flush_spool
from test_call import run_test_call

# Strong refs: asyncio only keeps weak ones to running tasks. Its size is the
# process-wide cap on concurrent test calls (each one runs a full agent).
_test_calls: set[asyncio.Task] = set()
MAX_TEST_CALLS = 5
# Calls this process will carry at once. One more is refused cleanly instead of slowing every live call
# (each call runs voice detection, turn detection and three suppliers' streams on a shared CPU).
MAX_CALLS = int(os.environ.get("VOICE_MAX_CALLS", "25"))
_live_calls = 0
_live_ids: set[str] = set()  # the calls above, by id: a second stream for one of them is refused
# A carrier's start message comes at once. A socket that sends none would hold a slot of the process for ever.
HANDSHAKE_SECS = float(os.environ.get("VOICE_HANDSHAKE_SECS", "10"))

# Every line says which call it belongs to (bot.run_call and the handshake below set it); "-" outside a call.
logger.remove()
logger.configure(extra={"call_id": "-"})
logger.add(
    sys.stderr,
    level="INFO",  # DEBUG carries the spoken text and transcripts
    diagnose=False,  # tracebacks must not print variable values (keys, the plan)
    format="{time:YYYY-MM-DD HH:mm:ss.SSS} | {level: <8} | call={extra[call_id]} | {name}:{function}:{line} - {message}",
)


async def _flush_forever():
    while True:
        try:
            sent = await flush_spool()
            if sent:
                logger.info(f"delivered {sent} spooled call results")
        except Exception as err:  # noqa: BLE001
            logger.warning(f"spool flush failed: {err}")
        await asyncio.sleep(60)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Last resort for background tasks nobody awaits: log it, keep serving live calls.
    asyncio.get_running_loop().set_exception_handler(
        lambda _loop, ctx: logger.error(f"unhandled: {ctx.get('message')} {ctx.get('exception')!r}")
    )
    task = asyncio.create_task(_flush_forever())
    yield
    task.cancel()
    await close_http()


app = FastAPI(lifespan=lifespan)


@app.get("/health")
async def health():
    return {"status": "ok", "liveCalls": _live_calls}


class TestCall(BaseModel):
    callId: str = Field(pattern=r"^test-[0-9a-f-]{36}$")
    language: str = Field(default="en", max_length=16)


@app.post("/internal/test-call", status_code=202)
async def test_call(body: TestCall, x_voice_token: str = Header(default="")):
    # Like Nest's internal routes: without the shared secret the route does not exist.
    if not TOKEN or not hmac.compare_digest(x_voice_token.encode(), TOKEN.encode()):
        raise HTTPException(status_code=404)
    if len(_test_calls) >= MAX_TEST_CALLS:
        raise HTTPException(status_code=429, detail="test line busy")
    task = asyncio.create_task(run_test_call(body.callId, body.language))
    _test_calls.add(task)
    task.add_done_callback(_test_calls.discard)
    return {"status": "started"}


async def _close(websocket: WebSocket) -> None:
    with suppress(Exception):  # already closed by the carrier is fine
        await websocket.close()


@app.websocket("/voice/{line}")
async def phone_stream(websocket: WebSocket, line: str):
    if line not in LINES:
        await websocket.close()
        return
    await websocket.accept()
    try:
        transport_type, call_data = await asyncio.wait_for(parse_telephony_websocket(websocket), HANDSHAKE_SECS)
    except Exception as err:  # noqa: BLE001 — silence, a bad start message or a drop: nothing to run
        logger.warning(f"stream closed before it started a call: {err!r}")
        await _close(websocket)
        return
    call_id = str(call_data.get("call_id") or "")
    stream_id = str(call_data.get("stream_id") or "")
    if transport_type != line or not call_id or not stream_id:
        logger.warning(f"rejected stream: type={transport_type}")
        await _close(websocket)
        return
    with logger.contextualize(call_id=call_id):
        await _carry(websocket, line, call_id, stream_id)


async def _carry(websocket: WebSocket, line: str, call_id: str, stream_id: str) -> None:
    global _live_calls
    if call_id in _live_ids:
        # The live call is not touched, and nothing is reported: Nest still has that one in hand.
        logger.warning("second stream for a live call, refused")
        await _close(websocket)
        return
    if _live_calls >= MAX_CALLS:
        # A real call, but no room: the caller hears a short line and Nest is told it ended, so it does not
        # sit "live" until it times out. The plan is only fetched for that line's language.
        logger.error(f"call ended as engine_error: refused, {_live_calls} calls live (VOICE_MAX_CALLS)")
        plan = await fetch_plan(call_id)
        if plan:
            await refuse_call(websocket, call_id, stream_id, plan, line)
            await deliver_result(
                call_id,
                {"transcript": [], "durationSeconds": 0, "endedReason": "engine_error", "usage": CallMeter().usage()},
            )
        await _close(websocket)
        return

    # The slot is taken before the plan is awaited, so calls arriving together cannot all pass the cap.
    _live_calls += 1
    _live_ids.add(call_id)
    try:
        # Only calls Nest placed (and still considers live) get a plan; anyone else is hung up.
        plan = await fetch_plan(call_id)
        if not plan:
            logger.warning("no live own-loop call; closing")
            return
        logger.info(f"call engine={plan.get('engine')} lang={call_language(plan)}")
        await run_call(websocket, call_id, stream_id, plan, line)
    finally:
        _live_calls -= 1
        _live_ids.discard(call_id)
        await _close(websocket)  # a pipeline that failed must not leave the socket open
