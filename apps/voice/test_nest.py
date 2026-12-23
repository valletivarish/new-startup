"""Run: python test_nest.py — rejected results are kept once, not retried forever; a flaky plan fetch retries."""
import asyncio
import os
import tempfile
from pathlib import Path

import httpx

import nest


def _with(handler):
    real = httpx.AsyncClient
    nest.httpx.AsyncClient = lambda **kw: real(transport=httpx.MockTransport(handler), **kw)
    return real


def test_rejected_result_is_kept_not_retried():
    nest.SPOOL = Path(tempfile.mkdtemp())
    real = _with(lambda req: httpx.Response(400, text="too many turns"))
    try:
        assert asyncio.run(nest._post("c1", {"transcript": []})) is True
        assert (nest.SPOOL / "rejected" / "c1.result.json").exists()
        assert asyncio.run(nest.flush_spool()) == 0  # the rejected copy is not re-sent
    finally:
        nest.httpx.AsyncClient = real


def test_server_error_is_retried_later():
    real = _with(lambda req: httpx.Response(503))
    try:
        assert asyncio.run(nest._post("c2", {})) is False
    finally:
        nest.httpx.AsyncClient = real


def test_plan_fetch_retries_then_succeeds():
    calls = {"n": 0}

    def handler(req):
        calls["n"] += 1
        return httpx.Response(502) if calls["n"] == 1 else httpx.Response(200, json={"language": "en"})

    real = _with(handler)
    try:
        assert asyncio.run(nest.fetch_plan("c3")) == {"language": "en"} and calls["n"] == 2
    finally:
        nest.httpx.AsyncClient = real


def test_corrupt_spool_file_does_not_block_the_next():
    nest.SPOOL = Path(tempfile.mkdtemp())
    (nest.SPOOL / "a.json").write_text('{"transcr')
    (nest.SPOOL / "b.json").write_text("{}")
    real = _with(lambda req: httpx.Response(200, json={}))
    try:
        assert asyncio.run(nest.flush_spool()) == 1
        assert not (nest.SPOOL / "b.json").exists() and (nest.SPOOL / "rejected" / "a.json").exists()
    finally:
        nest.httpx.AsyncClient = real


def test_spool_write_leaves_no_temp_file():
    nest.SPOOL = Path(tempfile.mkdtemp())
    nest._write(nest.SPOOL / "x.json", "{}")
    assert [p.name for p in nest.SPOOL.iterdir()] == ["x.json"]


def test_an_unwritable_spool_is_logged_and_does_not_raise():
    nest.SPOOL = Path(tempfile.mkdtemp()) / "no" / "file"
    (nest.SPOOL.parent).mkdir()
    nest.SPOOL.parent.joinpath("file").write_text("x")  # a file where the directory should be
    real = _with(lambda req: httpx.Response(503))
    try:
        asyncio.run(nest.deliver_result("c9", {}, attempts=1))  # must return, so the recording upload still runs
    finally:
        nest.httpx.AsyncClient = real


def test_an_unwritable_spool_with_a_4xx_answer_still_returns_and_a_stale_temp_file_is_cleaned():
    nest.SPOOL = Path(tempfile.mkdtemp()) / "no" / "file"
    nest.SPOOL.parent.mkdir()
    nest.SPOOL.parent.joinpath("file").write_text("x")
    real = _with(lambda req: httpx.Response(404))
    try:
        asyncio.run(nest.deliver_result("c8", {}, attempts=1))  # the rejected copy cannot be written: no raise
    finally:
        nest.httpx.AsyncClient = real
    nest.SPOOL = Path(tempfile.mkdtemp())
    (nest.SPOOL / "bad.json").write_text("{")
    (nest.SPOOL / "rejected").write_text("x")  # rejected/ cannot be made: the corrupt file is left, nothing raises
    old = nest.SPOOL / "old.tmp"
    old.write_text("{")
    os.utime(old, (1, 1))
    assert asyncio.run(nest.flush_spool()) == 0 and not old.exists()


if __name__ == "__main__":
    test_rejected_result_is_kept_not_retried()
    test_server_error_is_retried_later()
    test_plan_fetch_retries_then_succeeds()
    test_corrupt_spool_file_does_not_block_the_next()
    test_spool_write_leaves_no_temp_file()
    test_an_unwritable_spool_is_logged_and_does_not_raise()
    test_an_unwritable_spool_with_a_4xx_answer_still_returns_and_a_stale_temp_file_is_cleaned()
    print("ok")
