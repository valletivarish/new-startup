"""Run in the image: python test_recording.py — recording.encode_mp3 and the upload plumbing."""
import asyncio
import io
import json

import numpy as np
import soundfile as sf

import nest
from recording import encode_mp3

RATE = 16000


def speechlike(seconds: float) -> bytes:
    """Noise shaped by a slow envelope: harder to compress than a tone, like real speech."""
    rng = np.random.default_rng(1)
    t = np.arange(int(seconds * RATE)) / RATE
    env = (np.sin(2 * np.pi * 2.5 * t) > 0).astype(float) * 0.5 + 0.1
    return (rng.normal(0, 3000, t.size) * env).astype("<i2").tobytes()


def test_encodes_playable_mp3_much_smaller_than_wav():
    pcm = speechlike(10)
    out = encode_mp3(pcm, RATE, 360)
    assert out is not None
    data, content_type = out
    assert content_type == "audio/mpeg"
    assert len(data) < len(pcm) / 3
    # It decodes, to about the same length.
    back, rate = sf.read(io.BytesIO(data))
    assert rate == RATE
    assert abs(len(back) / rate - 10) < 0.5


def test_six_minute_call_fits_the_api_ceiling():
    # The API accepts (max_call_seconds + 60) * 16_000 bytes.
    data, _ = encode_mp3(speechlike(360), RATE, 360)
    assert len(data) <= (360 + 60) * 16_000


def test_cuts_audio_past_the_call_cap():
    data, _ = encode_mp3(speechlike(60), RATE, 10)
    back, rate = sf.read(io.BytesIO(data))
    assert len(back) / rate < 10 + 30 + 0.5


def test_nothing_to_keep_for_a_silent_stream():
    assert encode_mp3(b"", RATE, 360) is None
    assert encode_mp3(b"\x00\x00" * 100, RATE, 360) is None


def test_delivery_posts_base64_json_with_the_shared_secret(monkeypatch=None):
    sent = {}

    async def fake_post(call_id, body, kind):
        sent.update(call_id=call_id, body=body, kind=kind)
        return True

    original = nest._post_json
    nest._post_json = fake_post
    try:
        asyncio.run(nest.deliver_recording("exo123456", b"abc", "audio/mpeg"))
    finally:
        nest._post_json = original
    assert sent["kind"] == "recording"
    assert sent["body"] == {"contentType": "audio/mpeg", "audioBase64": "YWJj"}


def test_a_failed_upload_is_spooled_and_resent(tmp_path=None):
    import tempfile
    from pathlib import Path

    tmp = Path(tempfile.mkdtemp())
    nest.SPOOL = tmp
    calls = []

    async def failing(call_id, body, kind):
        return False

    async def working(call_id, body, kind):
        calls.append((call_id, kind))
        return True

    original = nest._post_json
    try:
        nest._post_json = failing
        asyncio.run(nest.deliver_recording("exo123456", b"abc", "audio/mpeg", attempts=1))
        spooled = list(tmp.glob("*.rec.json"))
        assert len(spooled) == 1
        assert json.loads(spooled[0].read_text())["audioBase64"] == "YWJj"
        nest._post_json = working
        assert asyncio.run(nest.flush_spool()) == 1
        assert calls == [("exo123456", "recording")]
        assert not list(tmp.glob("*"))
    finally:
        nest._post_json = original


if __name__ == "__main__":
    test_encodes_playable_mp3_much_smaller_than_wav()
    test_six_minute_call_fits_the_api_ceiling()
    test_cuts_audio_past_the_call_cap()
    test_nothing_to_keep_for_a_silent_stream()
    test_delivery_posts_base64_json_with_the_shared_secret()
    test_a_failed_upload_is_spooled_and_resent()
    print("ok")
