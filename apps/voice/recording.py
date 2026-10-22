"""Call recording: both sides of the call as one small mono file.

Pipecat's AudioBufferProcessor mixes what the candidate said and what the agent said into 16-bit
mono PCM. This turns that into MP3 (plays in every browser; about a tenth of the WAV's size) and
keeps it inside the ceiling the API enforces for a call of this length.
"""

from __future__ import annotations

import io

import numpy as np
import soundfile as sf
from loguru import logger

CONTENT_TYPE = "audio/mpeg"
# A little past the call cap: the goodbye is spoken after the limit fires.
SLACK_SECONDS = 30


def encode_mp3(pcm: bytes, sample_rate: int, max_seconds: int) -> tuple[bytes, str] | None:
    """16-bit mono PCM → (MP3 bytes, content type), or None when there is nothing worth keeping.

    Audio beyond `max_seconds` (+ slack) is dropped: the API refuses files longer than its
    6-minute-call ceiling, and a call that ran past its cap is a bug, not something to archive.
    """
    keep = (max_seconds + SLACK_SECONDS) * sample_rate * 2
    pcm = pcm[: keep - keep % 2]
    samples = np.frombuffer(pcm, dtype="<i2")
    # Under a quarter second there is no call to play back (a stream that never carried audio).
    if samples.size < sample_rate // 4:
        return None
    out = io.BytesIO()
    try:
        with sf.SoundFile(
            out,
            mode="w",
            samplerate=sample_rate,
            channels=1,
            format="MP3",
            subtype="MPEG_LAYER_III",
            bitrate_mode="VARIABLE",
            compression_level=0.6,
        ) as f:
            f.write(samples)
    except Exception as err:  # noqa: BLE001 — a recording problem must never cost the call its result
        logger.warning(f"recording could not be encoded: {err}")
        return None
    data = out.getvalue()
    return (data, CONTENT_TYPE) if data else None
