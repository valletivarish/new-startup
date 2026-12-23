"""Lines that are said again and again are made once: the opening line, "one moment", "are you still there",
the goodbye. `Reused` keeps the audio of a line the second time the same voice is asked for the same words, and
plays it back from disk after that, so the supplier is not paid (and not waited for) again.

What is kept is exactly what the supplier's run_tts produced: its audio frames, and the word timings a voice
with timings (ElevenLabs) reports, so the conversation still records what was said. A line that failed, was
cut off, or came from a voice whose audio does not pass through run_tts (the websocket voices) is never kept.

Off with TTS_REUSE=off. Clips live in TTS_REUSE_DIR (default: the temp folder), so a new container starts empty.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import tempfile
from pathlib import Path

from loguru import logger
from pipecat.frames.frames import ErrorFrame, TTSAudioRawFrame, TTSStartedFrame, TTSStoppedFrame

# A model's own long reply is not a fixed line; only short lines are worth keeping.
MAX_CHARS = 240
# ponytail: no eviction, saving just stops at this many clips; add least-recently-used removal if it fills.
MAX_CLIPS = 5000
MAX_COUNTED = 20000

_asked: dict[str, int] = {}  # how often each line was asked for since this process started


def folder() -> Path | None:
    if os.environ.get("TTS_REUSE", "on").lower() == "off":
        return None
    return Path(os.environ.get("TTS_REUSE_DIR") or Path(tempfile.gettempdir()) / "hrvoice-tts-reuse")


def _load(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def _save(path: Path, clip: dict) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        if sum(1 for _ in path.parent.iterdir()) >= MAX_CLIPS:
            return
        tmp = path.with_suffix(f".{os.getpid()}.tmp")
        tmp.write_text(json.dumps(clip))
        os.replace(tmp, path)  # a call reading at the same moment sees the whole clip or none
    except OSError as err:
        logger.warning(f"could not keep a spoken line for reuse: {err}")


class Reused:
    """Mixin for an HTTP voice: put it after Watched and before the supplier's class."""

    _tape: list | None = None

    def _reuse_key(self, text: str) -> str:
        # Everything that changes how the line sounds: supplier, voice, model, style, pace, language, sample rate.
        made_by = [type(self).__name__, repr(self._settings), self.sample_rate,
                   getattr(self, "_gemini", None), getattr(self, "_style_prompt", None),
                   getattr(self, "_voice_settings", None), text]
        return hashlib.sha256(json.dumps(made_by, default=str).encode()).hexdigest()

    async def add_word_timestamps(self, word_times, context_id=None, **kwargs):
        if self._tape is not None:
            base = getattr(self, "_cumulative_time", 0)
            self._tape.append(["w", [[w, t - base] for w, t in word_times], kwargs])
        await super().add_word_timestamps(word_times, context_id, **kwargs)

    async def run_tts(self, text: str, context_id: str):
        where = folder()
        if where is None or len(text) > MAX_CHARS:
            async for frame in super().run_tts(text, context_id):
                yield frame
            return
        key = self._reuse_key(text)
        path = where / f"{key}.json"
        clip = _load(path)
        if clip:
            async for frame in self._replay(clip, text, context_id):
                yield frame
            return
        if len(_asked) >= MAX_COUNTED:
            _asked.clear()
        _asked[key] = _asked.get(key, 0) + 1
        keep = _asked[key] >= 2  # said before: it is a fixed line, not a one-off reply
        tape: list = []
        started_at = getattr(self, "_cumulative_time", 0)
        self._tape = tape if keep else None
        whole = False
        try:
            async for frame in super().run_tts(text, context_id):
                if isinstance(frame, ErrorFrame):
                    keep = False
                elif keep and isinstance(frame, TTSAudioRawFrame):
                    tape.append(["a", base64.b64encode(frame.audio).decode(), frame.sample_rate])
                elif keep and isinstance(frame, TTSStartedFrame):
                    tape.append(["s"])
                elif keep and isinstance(frame, TTSStoppedFrame):
                    tape.append(["e"])
                yield frame
            whole = True
        finally:
            self._tape = None
        if keep and whole and any(e[0] == "a" for e in tape):
            _save(path, {"events": tape, "seconds": getattr(self, "_cumulative_time", 0) - started_at})

    async def _replay(self, clip: dict, text: str, context_id: str):
        base = getattr(self, "_cumulative_time", 0)
        await self.stop_ttfb_metrics()
        for event in clip["events"]:
            if event[0] == "a":
                yield TTSAudioRawFrame(base64.b64decode(event[1]), event[2], 1, context_id=context_id)
            elif event[0] == "w":
                await super().add_word_timestamps([(w, t + base) for w, t in event[1]], context_id, **event[2])
            elif event[0] == "s":
                yield TTSStartedFrame(context_id=context_id)
            elif event[0] == "e":
                yield TTSStoppedFrame(context_id=context_id)
        # What the supplier's own run_tts leaves behind for the next sentence of the same reply.
        if hasattr(self, "_cumulative_time"):
            self._cumulative_time = base + clip.get("seconds", 0)
        if hasattr(self, "_previous_text"):
            self._previous_text = f"{self._previous_text} {text}".strip()
