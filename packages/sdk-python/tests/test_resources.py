"""client.agents, client.contacts, client.lists, client.campaigns and client.calls (R4), sync and async."""

import asyncio
import json

import httpx

from hrvoice import AsyncHRVoice, HRVoice


def recorder(*bodies):
    """A MockTransport that answers from a list (status, body) and records what it was sent."""
    seen: list[httpx.Request] = []
    items = list(bodies)

    def handler(request: httpx.Request):
        seen.append(request)
        status, body = items.pop(0)
        return httpx.Response(status, json=body) if body is not None else httpx.Response(status)

    return httpx.MockTransport(handler), seen


def test_agents_create_publish_and_list():
    draft = {"id": "a1", "name": "City Foods order check", "status": "draft", "publishedVersionId": None}
    transport, seen = recorder((201, draft), (200, {**draft, "status": "published", "publishedVersionId": "v1"}), (200, {"agents": [draft], "nextCursor": None}))
    with HRVoice("nx_test_x", "http://api.test", transport=transport) as hv:
        assert hv.agents.create({"name": "City Foods order check", "startingPoint": "order_confirmation"})["status"] == "draft"
        assert hv.agents.publish("a1")["publishedVersionId"] == "v1"
        assert len(hv.agents.list(status="published", limit=5)["agents"]) == 1
    assert [f"{r.method} {r.url}" for r in seen] == [
        "POST http://api.test/v1/agents",
        "POST http://api.test/v1/agents/a1/publish",
        "GET http://api.test/v1/agents?status=published&limit=5",
    ]
    assert json.loads(seen[0].content) == {"name": "City Foods order check", "startingPoint": "order_confirmation"}
    assert seen[0].headers["idempotency-key"]


def test_contacts_lists_campaigns_and_calls_follow_the_routes():
    consent = {"purpose": "service", "given": True}
    transport, seen = recorder(
        (201, {"id": "c1", "created": True}),
        (201, {"contacts": [{"id": "c2", "created": True}]}),
        (200, {"contactId": "c1", "optedOut": True, "at": "t"}),
        (204, None),
        (201, {"id": "l1"}),
        (200, {"added": 2, "alreadyIn": 0}),
        (201, {"id": "k1"}),
        (200, {"id": "k1"}),
        (202, {"id": "x1", "status": "queued"}),
        (200, {"calls": [], "nextCursor": None}),
    )
    with HRVoice("nx_test_x", "http://api.test", transport=transport) as hv:
        assert hv.contacts.create({"phone": "+91 98100 00701", "fullName": "Asha Rao", "consent": consent})["created"] is True
        assert hv.contacts.create_many([{"phone": "+91 98100 00702", "fullName": "Ravi Nair", "consent": consent}])["contacts"][0]["id"] == "c2"
        assert hv.contacts.opt_out("c1", "asked")["optedOut"] is True
        assert hv.contacts.delete("c1") is None
        hv.lists.create({"name": "City Foods evening orders"})
        assert hv.lists.add_members("l1", ["c1", "c2"])["added"] == 2
        hv.campaigns.create({"name": "Evening", "agentId": "a1", "listIds": ["l1"]})
        hv.campaigns.start("k1")
        assert hv.calls.create({"agentId": "a1", "contactId": "c1"}, idempotency_key="once")["status"] == "queued"
        hv.calls.list(from_="2026-12-01T00:00:00Z", agent_id="a1")
    assert [r.method for r in seen] == ["POST", "POST", "POST", "DELETE", "POST", "POST", "POST", "POST", "POST", "GET"]
    assert seen[8].headers["idempotency-key"] == "once"
    assert dict(seen[9].url.params) == {"from": "2026-12-01T00:00:00Z", "agentId": "a1"}


def test_the_async_client_has_the_same_resources():
    async def run():
        transport, seen = recorder((201, {"id": "x1", "status": "queued"}), (200, {"id": "x1", "status": "queued"}))
        async with AsyncHRVoice("nx_test_x", "http://api.test", transport=transport) as hv:
            made = await hv.calls.create({"agentId": "a1", "contactId": "c1"})
            got = await hv.calls.get(made["id"])
        return got, seen

    got, seen = asyncio.run(run())
    assert got["id"] == "x1"
    assert seen[0].url.path == "/v1/calls" and seen[1].url.path == "/v1/calls/x1"
