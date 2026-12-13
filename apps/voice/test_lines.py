"""Run: python -m pytest test_lines.py  (or python test_lines.py)"""
import os

from lines import LINES


def test_each_line_builds_its_serializer():
    os.environ["PLIVO_AUTH_ID"] = "MA1"
    os.environ["PLIVO_AUTH_TOKEN"] = "tok"
    exotel = LINES["exotel"].serializer("stream-1", "call-1")
    plivo = LINES["plivo"].serializer("stream-2", "call-2")
    assert type(exotel).__name__ == "ExotelFrameSerializer"
    assert type(plivo).__name__ == "PlivoFrameSerializer"
    assert plivo._stream_id == "stream-2" and plivo._call_id == "call-2" and plivo._auth_id == "MA1"


if __name__ == "__main__":
    test_each_line_builds_its_serializer()
    print("ok")
