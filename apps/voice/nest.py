"""Talking to the Nest API: fetch a call's plan, deliver its result.

A result must not be lost if the API is briefly down: delivery retries with
backoff, then spools to disk; `flush_spool` re-sends spooled results.
"""

from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import os
import time
from pathlib import Path

import httpx
from loguru import logger

API_URL = os.environ.get("NEST_INTERNAL_URL", "http://api:3001").rstrip("/")
TOKEN = os.environ.get("VOICE_INTERNAL_TOKEN", "")
# ponytail: spool lives on the container's disk; a volume makes it survive restarts.
SPOOL = Path(os.environ.get("VOICE_SPOOL_DIR", "/tmp/voice-spool"))


def _headers() -> dict[str, str]:
    return {"x-voice-token": TOKEN}


async def fetch_plan(call_id: str, attempts: int = 3) -> dict | None:
    """The call's plan; None when Nest doesn't know the call or stays unreachable (the caller is hung up)."""
    for attempt in range(attempts):
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                res = await client.get(f"{API_URL}/internal/voice/calls/{call_id}", headers=_headers())
            if res.status_code == 404:
                return None
            if res.is_success:
                return res.json()
            logger.warning(f"plan for {call_id}: HTTP {res.status_code}")
        except httpx.HTTPError as err:
            logger.warning(f"plan for {call_id} failed: {err}")
        if attempt + 1 < attempts:
            await asyncio.sleep(0.5 * 2**attempt)
    return None


async def call_tool(call_id: str, name: str, args: dict) -> dict:
    """Run one of the plan's tools in Nest (the receptionist's calendar, messages). Never raises."""
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            res = await client.post(
                f"{API_URL}/internal/voice/calls/{call_id}/tools/{name}", headers=_headers(), json=args
            )
        if res.is_success:
            return res.json()
        logger.warning(f"tool {name} for {call_id} failed: HTTP {res.status_code}")
    except httpx.HTTPError as err:
        logger.warning(f"tool {name} for {call_id} failed: {err}")
    return {"ok": False, "error": "That did not work just now. Offer to take a message instead."}


def _write(path: Path, text: str) -> None:
    """Temp file then rename: a crash mid-write leaves no half file for the flush to trip over."""
    tmp = path.with_suffix(".tmp")
    try:
        tmp.write_text(text)
        os.replace(tmp, path)
    except OSError:
        tmp.unlink(missing_ok=True)  # no stray temp file left behind
        raise


ROUTES = {"result": "result", "recording": "recording"}


async def _post_json(call_id: str, body: dict, kind: str) -> bool:
    """POST one of a call's deliveries; True when the API took it (or will never want it)."""
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            res = await client.post(
                f"{API_URL}/internal/voice/calls/{call_id}/{ROUTES[kind]}", headers=_headers(), json=body
            )
        if 400 <= res.status_code < 500 and res.status_code not in (408, 429):
            if call_id.startswith("demo-"):
                logger.error(f"{kind} for {call_id} rejected ({res.status_code}); a website demo is never kept")
                return True
            # Rejected for good (unknown call, too many turns, wrong type): sending it again won't help.
            # Keep a copy for a person to look at instead of retrying it forever.
            dead = SPOOL / "rejected"
            try:
                dead.mkdir(parents=True, exist_ok=True)
                _write(dead / f"{call_id}.{kind}.json", json.dumps(body))
                kept = f"kept in {dead}"
            except OSError as err:  # an unwritable volume must not cost the caller its upload and cleanup
                kept = f"could not be kept ({err}); it is lost"
            logger.error(f"{kind} for {call_id} rejected ({res.status_code}): {res.text[:200]}; {kept}")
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
    if call_id.startswith("demo-"):  # what a visitor said on the website's demo is never written to disk
        logger.error(f"{kind} for {call_id} could not be delivered; a website demo is never kept")
        return
    try:
        SPOOL.mkdir(parents=True, exist_ok=True)
        _write(SPOOL / spool_name, json.dumps(body))
    except OSError as err:
        # Disk full or a bad volume: the caller still has its recording upload and cleanup to run.
        logger.error(f"{kind} for {call_id} could not be delivered or spooled ({err}); it is lost")
        return
    logger.error(f"{kind} for {call_id} could not be delivered after {attempts} attempts; spooled for a retry")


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
    for stale in SPOOL.glob("*.tmp"):  # left by a crash mid-write; a write in progress is seconds old
        with contextlib.suppress(FileNotFoundError):  # the write finished between the listing and here
            if time.time() - stale.stat().st_mtime > 300:
                stale.unlink()
    for path in sorted(SPOOL.glob("*.json")):
        recording = path.name.endswith(".rec.json")
        call_id = path.name.removesuffix(".rec.json" if recording else ".json")
        try:
            body = json.loads(path.read_text())
        except ValueError as err:  # a half-written file must not block the ones after it
            dead = SPOOL / "rejected"
            try:
                dead.mkdir(parents=True, exist_ok=True)
                os.replace(path, dead / path.name)
                logger.error(f"spool file {path.name} is corrupt ({err}); moved to {dead}")
            except OSError as move_err:  # still there next pass; the files after it must not wait
                logger.error(f"spool file {path.name} is corrupt ({err}) and could not be moved ({move_err})")
            continue
        if await _post_json(call_id, body, "recording" if recording else "result"):
            path.unlink(missing_ok=True)
            delivered += 1
    return delivered
