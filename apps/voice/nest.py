"""Talking to the Nest API: fetch a call's plan, deliver its result.

A result must not be lost if the API is briefly down: delivery retries with
backoff, then spools to disk; `flush_spool` re-sends spooled results.
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
from pathlib import Path

import httpx
from loguru import logger

API_URL = os.environ.get("NEST_INTERNAL_URL", "http://api:3001").rstrip("/")
TOKEN = os.environ.get("VOICE_INTERNAL_TOKEN", "")
# ponytail: spool lives on the container's disk; a volume makes it survive restarts.
SPOOL = Path(os.environ.get("VOICE_SPOOL_DIR", "/tmp/voice-spool"))


def _headers() -> dict[str, str]:
    return {"x-voice-token": TOKEN}


async def fetch_plan(call_id: str) -> dict | None:
    async with httpx.AsyncClient(timeout=5) as client:
        res = await client.get(f"{API_URL}/internal/voice/calls/{call_id}", headers=_headers())
    if res.status_code == 404:
        return None
    res.raise_for_status()
    return res.json()


ROUTES = {"result": "result", "recording": "recording"}


async def _post_json(call_id: str, body: dict, kind: str) -> bool:
    """POST one of a call's deliveries; True when the API took it (or will never want it)."""
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            res = await client.post(
                f"{API_URL}/internal/voice/calls/{call_id}/{ROUTES[kind]}", headers=_headers(), json=body
            )
        if res.status_code == 404:
            logger.warning(f"{kind} for {call_id} rejected (404); dropping")
            return True
        if res.status_code == 422 and kind == "recording":
            # Wrong type or too big for this call: sending it again will not change that.
            logger.warning(f"recording for {call_id} refused (422); dropping")
            return True
        return res.is_success
    except httpx.HTTPError as err:
        logger.warning(f"{kind} post failed for {call_id}: {err}")
        return False


async def _post(call_id: str, result: dict) -> bool:
    return await _post_json(call_id, result, "result")


async def _deliver(call_id: str, body: dict, kind: str, spool_name: str, attempts: int) -> None:
    for attempt in range(attempts):
        if await _post_json(call_id, body, kind):
            return
        await asyncio.sleep(2**attempt)
    SPOOL.mkdir(parents=True, exist_ok=True)
    (SPOOL / spool_name).write_text(json.dumps(body))
    logger.error(f"{kind} for {call_id} spooled after {attempts} failed attempts")


async def deliver_result(call_id: str, result: dict, attempts: int = 4) -> None:
    await _deliver(call_id, result, "result", f"{call_id}.json", attempts)


async def deliver_recording(call_id: str, audio: bytes, content_type: str, attempts: int = 3) -> None:
    """Upload the call's audio after its result. A recording is never worth losing the call over."""
    body = {"contentType": content_type, "audioBase64": base64.b64encode(audio).decode("ascii")}
    await _deliver(call_id, body, "recording", f"{call_id}.rec.json", attempts)


async def flush_spool() -> int:
    """Re-send spooled results and recordings; returns how many were delivered."""
    if not SPOOL.exists():
        return 0
    delivered = 0
    for path in sorted(SPOOL.glob("*.json")):
        recording = path.name.endswith(".rec.json")
        call_id = path.name.removesuffix(".rec.json" if recording else ".json")
        if await _post_json(call_id, json.loads(path.read_text()), "recording" if recording else "result"):
            path.unlink(missing_ok=True)
            delivered += 1
    return delivered
