"""Phone lines: one entry per carrier that can stream a call to us.

Strategy + registry, the same shape as apps/api/src/telephony: the call loop
never knows which carrier it is talking to; it gets a serializer that turns
that carrier's media frames into Pipecat audio and back. Adding a carrier is
one entry in LINES (Pipecat ships serializers for Twilio, Telnyx and more).
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Callable

from pipecat.serializers.base_serializer import FrameSerializer
from pipecat.serializers.exotel import ExotelFrameSerializer
from pipecat.serializers.plivo import PlivoFrameSerializer


@dataclass(frozen=True)
class PhoneLine:
    name: str
    serializer: Callable[[str, str], FrameSerializer]  # (stream_id, call_id) -> serializer


def _plivo(stream_id: str, call_id: str) -> FrameSerializer:
    # With credentials the serializer can hang the call up itself when the agent ends it.
    return PlivoFrameSerializer(
        stream_id=stream_id,
        call_id=call_id,
        auth_id=os.environ.get("PLIVO_AUTH_ID") or None,
        auth_token=os.environ.get("PLIVO_AUTH_TOKEN") or None,
    )


LINES: dict[str, PhoneLine] = {
    "exotel": PhoneLine("exotel", lambda stream_id, call_id: ExotelFrameSerializer(stream_sid=stream_id, call_sid=call_id)),
    "plivo": PhoneLine("plivo", _plivo),
}
