"""HRVoice /v1 clients (sync and async) over httpx."""

from __future__ import annotations

import asyncio
import random
import time
import uuid
from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote

import httpx

from ._generated import (
    Agent,
    AgentCreate,
    Call,
    CallToContact,
    Campaign,
    CampaignCreate,
    CampaignRetry,
    Candidate,
    CandidateCreate,
    CandidateCreated,
    Contact,
    ContactCreate,
    ContactCreated,
    ContactList,
    ContactPatch,
    Job,
    JobCreate,
    JobPatch,
    ListCreate,
    ListMembersAdded,
    OptedOut,
    Result,
    Usage,
    WebhookAttempt,
    WebhookDelivery,
    WebhookEndpoint,
    WebhookEndpointCreate,
    WebhookEndpointCreated,
    WebhookEndpointUpdate,
)

_RETRY_STATUS = {429, 500, 502, 503, 504}


class HRVoiceError(Exception):
    """Any non-2xx answer, carrying the API's error envelope."""

    def __init__(self, status: int, body: dict[str, Any] | None, fallback: str) -> None:
        body = body or {}
        self.status = status
        self.code: str = body.get("code") or ("network_error" if status == 0 else "http_error")
        self.message: str = body.get("message") or fallback
        self.request_id: str | None = body.get("request_id")
        self.fields: list[dict[str, str]] = body.get("errors") or []
        self.details: dict[str, Any] = body.get("details") or {}
        super().__init__(self.message)

    @property
    def resets_at(self) -> datetime | None:
        """When a rate or call limit lifts (``details.resetsAt``), if the API said."""
        r = self.details.get("resetsAt")
        return datetime.fromisoformat(r.replace("Z", "+00:00")) if isinstance(r, str) else None


def _q(s: str) -> str:
    return quote(s, safe="")


def _backoff(attempt: int) -> float:
    """0.5 s, 1 s, 2 s ... capped at 8 s, with jitter."""
    return min(8.0, 0.5 * 2**attempt) * (0.75 + random.random() * 0.5)


class _Base:
    def __init__(
        self,
        api_key: str,
        base_url: str,
        *,
        max_retries: int = 2,
        max_retry_delay: float = 30.0,
        timeout: float = 30.0,
    ) -> None:
        if not api_key:
            raise ValueError("HRVoice: api_key is required")
        if not base_url:
            raise ValueError("HRVoice: base_url is required")
        self._key = api_key
        self._base = base_url.rstrip("/")
        self._retries = max_retries
        self._max_delay = max_retry_delay
        self._timeout = timeout

    @property
    def is_test(self) -> bool:
        return self._key.startswith(("nx_test_", "hrv_test_"))

    def recording_url(self, call_id: str) -> str:
        """Where the recording streams from (needs this key as a Bearer token)."""
        return f"{self._base}/v1/calls/{_q(call_id)}/recording"

    def _prepare(self, method: str, path: str, body: Any, params: dict[str, Any] | None, idem: str | None) -> dict[str, Any]:
        headers = {"authorization": f"Bearer {self._key}", "accept": "application/json"}
        if method != "GET":
            # Reused across retries, so a retried write never runs twice.
            headers["idempotency-key"] = idem or str(uuid.uuid4())
        kw: dict[str, Any] = {"method": method, "url": f"{self._base}{path}", "headers": headers}
        if params:
            kw["params"] = {k: v for k, v in params.items() if v is not None}
        if body is not None:
            kw["json"] = body
        return kw

    def _failure(self, r: httpx.Response, attempt: int) -> tuple[HRVoiceError, float | None]:
        """The error for a non-2xx response, and how long to wait before a retry (None: don't)."""
        try:
            parsed = r.json()
            body = parsed if isinstance(parsed, dict) and "code" in parsed else None
        except ValueError:
            body = None
        err = HRVoiceError(r.status_code, body, f"HTTP {r.status_code}")
        if attempt >= self._retries or not (r.status_code in _RETRY_STATUS or err.code == "idempotency_in_progress"):
            return err, None
        wait = _backoff(attempt)
        if err.resets_at:
            wait = max(wait, (err.resets_at - datetime.now(timezone.utc)).total_seconds())
        try:
            wait = max(wait, float(r.headers.get("retry-after", "")))
        except ValueError:
            pass
        return err, (wait if wait <= self._max_delay else None)

    @staticmethod
    def _body(r: httpx.Response) -> Any:
        return r.json() if r.content else None


# ---- Assistants, people, lists, campaigns and calls to people (R4) ----
# One set of methods serves both clients: they call ``json``, which answers a value in ``HRVoice`` and an awaitable in
# ``AsyncHRVoice`` (use ``await client.agents.create(...)`` there). Lists answer one page with ``nextCursor``.
# ponytail: the annotations describe the sync answers; upgrade path is generating the async classes from the same table.

Json = Any


class _Resource:
    def __init__(self, json: Any) -> None:
        self._j = json


class _Agents(_Resource):
    def starting_points(self) -> Json:
        """The ready-made assistants you can start from: ``{"startingPoints": [...]}``."""
        return self._j("GET", "/v1/starting-points")

    def list(self, *, status: str | None = None, limit: int | None = None, cursor: str | None = None) -> Json:
        """One page: ``{"agents": [...], "nextCursor": ...}``."""
        return self._j("GET", "/v1/agents", params={"status": status, "limit": limit, "cursor": cursor})

    def get(self, agent_id: str) -> Agent:
        return self._j("GET", f"/v1/agents/{_q(agent_id)}")

    def create(self, agent: AgentCreate, *, idempotency_key: str | None = None) -> Agent:
        """Makes a draft. Wording, steps and voice are edited in the app."""
        return self._j("POST", "/v1/agents", agent, idem=idempotency_key)

    def publish(self, agent_id: str, version_id: str | None = None, *, idempotency_key: str | None = None) -> Agent:
        """Publishes the newest draft, or ``version_id``. An assistant that fails the checks is a 422 listing what to fix."""
        return self._j("POST", f"/v1/agents/{_q(agent_id)}/publish", {"versionId": version_id} if version_id else {}, idem=idempotency_key)

    def versions(self, agent_id: str, *, limit: int | None = None, cursor: str | None = None) -> Json:
        return self._j("GET", f"/v1/agents/{_q(agent_id)}/versions", params={"limit": limit, "cursor": cursor})


class _Contacts(_Resource):
    def create(self, contact: ContactCreate, *, idempotency_key: str | None = None) -> ContactCreated:
        """Adds a person, or updates the one who already has the number (``created`` says which)."""
        return self._j("POST", "/v1/contacts", contact, idem=idempotency_key)

    def create_many(self, contacts: list[ContactCreate], *, idempotency_key: str | None = None) -> Json:
        """1-100 people in one request: ``{"contacts": [...]}``."""
        return self._j("POST", "/v1/contacts", {"contacts": contacts}, idem=idempotency_key)

    def list(
        self,
        *,
        phone: str | None = None,
        email: str | None = None,
        external_id: str | None = None,
        list_id: str | None = None,
        tag: str | None = None,
        opted_out: bool | None = None,
        limit: int | None = None,
        cursor: str | None = None,
    ) -> Json:
        """One page: ``{"contacts": [...], "nextCursor": ...}``. ``phone`` and ``email`` need a key that may read contact details."""
        return self._j("GET", "/v1/contacts", params={
            "phone": phone, "email": email, "externalId": external_id, "listId": list_id, "tag": tag,
            "optedOut": None if opted_out is None else ("true" if opted_out else "false"), "limit": limit, "cursor": cursor,
        })

    def get(self, contact_id: str) -> Contact:
        return self._j("GET", f"/v1/contacts/{_q(contact_id)}")

    def update(self, contact_id: str, patch: ContactPatch, *, idempotency_key: str | None = None) -> Contact:
        return self._j("PATCH", f"/v1/contacts/{_q(contact_id)}", patch, idem=idempotency_key)

    def delete(self, contact_id: str, *, idempotency_key: str | None = None) -> None:
        """Removes the person and everything about them."""
        return self._j("DELETE", f"/v1/contacts/{_q(contact_id)}", idem=idempotency_key)

    def opt_out(self, contact_id: str, note: str | None = None, *, idempotency_key: str | None = None) -> OptedOut:
        """They asked not to be called: queued calls are cancelled and nothing here can undo it."""
        return self._j("POST", f"/v1/contacts/{_q(contact_id)}/opt-out", {"note": note} if note else {}, idem=idempotency_key)


class _Lists(_Resource):
    def list(self, *, limit: int | None = None, cursor: str | None = None) -> Json:
        return self._j("GET", "/v1/lists", params={"limit": limit, "cursor": cursor})

    def create(self, list_: ListCreate, *, idempotency_key: str | None = None) -> ContactList:
        return self._j("POST", "/v1/lists", list_, idem=idempotency_key)

    def add_members(self, list_id: str, contact_ids: list[str], *, idempotency_key: str | None = None) -> ListMembersAdded:
        return self._j("POST", f"/v1/lists/{_q(list_id)}/members", {"contactIds": contact_ids}, idem=idempotency_key)

    def remove_member(self, list_id: str, contact_id: str, *, idempotency_key: str | None = None) -> None:
        return self._j("DELETE", f"/v1/lists/{_q(list_id)}/members/{_q(contact_id)}", idem=idempotency_key)


class _Campaigns(_Resource):
    def create(self, campaign: CampaignCreate, *, idempotency_key: str | None = None) -> Campaign:
        return self._j("POST", "/v1/campaigns", campaign, idem=idempotency_key)

    def list(self, *, status: str | None = None, limit: int | None = None, cursor: str | None = None) -> Json:
        return self._j("GET", "/v1/campaigns", params={"status": status, "limit": limit, "cursor": cursor})

    def get(self, campaign_id: str) -> Campaign:
        return self._j("GET", f"/v1/campaigns/{_q(campaign_id)}")

    def start(self, campaign_id: str, *, idempotency_key: str | None = None) -> Campaign:
        return self._j("POST", f"/v1/campaigns/{_q(campaign_id)}/start", idem=idempotency_key)

    def pause(self, campaign_id: str, *, idempotency_key: str | None = None) -> Campaign:
        return self._j("POST", f"/v1/campaigns/{_q(campaign_id)}/pause", idem=idempotency_key)

    def resume(self, campaign_id: str, *, idempotency_key: str | None = None) -> Campaign:
        return self._j("POST", f"/v1/campaigns/{_q(campaign_id)}/resume", idem=idempotency_key)

    def cancel(self, campaign_id: str, *, idempotency_key: str | None = None) -> Campaign:
        """Final."""
        return self._j("POST", f"/v1/campaigns/{_q(campaign_id)}/cancel", idem=idempotency_key)

    def retry(self, campaign_id: str, retry: CampaignRetry, *, idempotency_key: str | None = None) -> Campaign:
        return self._j("POST", f"/v1/campaigns/{_q(campaign_id)}/retry", retry, idem=idempotency_key)

    def results(self, campaign_id: str, *, outcome: str | None = None, limit: int | None = None, cursor: str | None = None) -> Json:
        return self._j("GET", f"/v1/campaigns/{_q(campaign_id)}/results", params={"outcome": outcome, "limit": limit, "cursor": cursor})


class _Calls(_Resource):
    def create(self, call: CallToContact, *, idempotency_key: str | None = None) -> Call:
        """An assistant calls one person (202). Poll ``get``, or listen for call.completed / call.failed."""
        return self._j("POST", "/v1/calls", call, idem=idempotency_key)

    def list(
        self,
        *,
        from_: str | None = None,
        to: str | None = None,
        status: str | None = None,
        agent_id: str | None = None,
        contact_id: str | None = None,
        campaign_id: str | None = None,
        direction: str | None = None,
        limit: int | None = None,
        cursor: str | None = None,
    ) -> Json:
        """One page: ``{"calls": [...], "nextCursor": ...}``. ``from_`` and ``to`` are ISO 8601 times."""
        return self._j("GET", "/v1/calls", params={
            "from": from_, "to": to, "status": status, "agentId": agent_id, "contactId": contact_id,
            "campaignId": campaign_id, "direction": direction, "limit": limit, "cursor": cursor,
        })

    def get(self, call_id: str) -> Call:
        return self._j("GET", f"/v1/calls/{_q(call_id)}")


def _resources(owner: Any) -> None:
    owner.agents = _Agents(owner._json)
    owner.contacts = _Contacts(owner._json)
    owner.lists = _Lists(owner._json)
    owner.campaigns = _Campaigns(owner._json)
    owner.calls = _Calls(owner._json)


class HRVoice(_Base):
    """Sync client. ``HRVoice(api_key="nx_test_...", base_url="https://...")``."""

    def __init__(self, api_key: str, base_url: str, *, transport: httpx.BaseTransport | None = None, **kw: Any) -> None:
        super().__init__(api_key, base_url, **kw)
        self._http = httpx.Client(timeout=self._timeout, transport=transport)
        _resources(self)

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> HRVoice:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def _send(self, method: str, path: str, body: Any = None, params: dict[str, Any] | None = None, idem: str | None = None) -> httpx.Response:
        kw = self._prepare(method, path, body, params, idem)
        attempt = 0
        while True:
            try:
                r = self._http.request(**kw)
            except httpx.TransportError as e:
                if attempt >= self._retries:
                    raise HRVoiceError(0, None, f"HRVoice request failed: {e}") from e
                time.sleep(_backoff(attempt))
                attempt += 1
                continue
            if r.is_success:
                return r
            err, wait = self._failure(r, attempt)
            if wait is None:
                raise err
            time.sleep(wait)
            attempt += 1

    def _json(self, method: str, path: str, body: Any = None, params: dict[str, Any] | None = None, idem: str | None = None) -> Any:
        return self._body(self._send(method, path, body, params, idem))

    # Account
    def ping(self) -> dict[str, Any]:
        """Checks the key; returns its company and key mode."""
        return self._json("GET", "/v1/ping")

    def openapi(self) -> dict[str, Any]:
        return self._json("GET", "/v1/openapi.json")

    # Jobs
    def list_jobs(self) -> list[Job]:
        return self._json("GET", "/v1/jobs")["jobs"]

    def create_job(self, job: JobCreate, *, idempotency_key: str | None = None) -> Job:
        """``mustAskQuestions`` are asked on every screen for this job."""
        return self._json("POST", "/v1/jobs", job, idem=idempotency_key)

    def get_job(self, job_id: str) -> Job:
        return self._json("GET", f"/v1/jobs/{_q(job_id)}")

    def update_job(self, job_id: str, patch: JobPatch, *, idempotency_key: str | None = None) -> Job:
        return self._json("PATCH", f"/v1/jobs/{_q(job_id)}", patch, idem=idempotency_key)

    # Candidates
    def list_candidates(self, job_id: str, *, limit: int | None = None, cursor: str | None = None) -> dict[str, Any]:
        """One page: ``{"candidates": [...], "nextCursor": ...}``."""
        return self._json("GET", f"/v1/jobs/{_q(job_id)}/candidates", params={"limit": limit, "cursor": cursor})

    def add_candidate(self, job_id: str, candidate: CandidateCreate, *, idempotency_key: str | None = None) -> CandidateCreated:
        """``consent: True`` is required. An ``externalId`` already on the job updates in place (``created`` False)."""
        return self._json("POST", f"/v1/jobs/{_q(job_id)}/candidates", candidate, idem=idempotency_key)

    def add_candidates(self, job_id: str, candidates: list[CandidateCreate], *, idempotency_key: str | None = None) -> list[CandidateCreated]:
        """1-100 candidates in one request."""
        return self._json("POST", f"/v1/jobs/{_q(job_id)}/candidates", {"candidates": candidates}, idem=idempotency_key)["candidates"]

    def get_candidate(self, job_id: str, candidate_id: str) -> Candidate:
        return self._json("GET", f"/v1/jobs/{_q(job_id)}/candidates/{_q(candidate_id)}")

    # Calls and results
    def start_call(self, job_id: str, candidate_id: str, *, consent: bool = False, idempotency_key: str | None = None) -> Call:
        """Queues a screening call. Poll ``get_call`` or listen for call.completed / call.failed.

        Refused with ``consent_required`` when the person's agreement ran out: pass ``consent=True`` if they agreed again.
        """
        return self._json("POST", f"/v1/jobs/{_q(job_id)}/candidates/{_q(candidate_id)}/calls", {"consent": True} if consent else None, idem=idempotency_key)

    def get_call(self, call_id: str) -> Call:
        return self._json("GET", f"/v1/calls/{_q(call_id)}")

    def get_results(self, job_id: str, candidate_id: str) -> Result:
        """The candidate's latest screen: answers, summary, transcript. Never a score."""
        return self._json("GET", f"/v1/jobs/{_q(job_id)}/candidates/{_q(candidate_id)}/results")

    def get_recording(self, call_id: str) -> tuple[str, bytes]:
        """``(content_type, audio bytes)``."""
        r = self._send("GET", f"/v1/calls/{_q(call_id)}/recording")
        return r.headers.get("content-type", "application/octet-stream"), r.content

    # Usage
    def get_usage(self, month: str | None = None) -> Usage:
        """Calls placed and billable screens for ``month`` (YYYY-MM, default this month IST)."""
        return self._json("GET", "/v1/usage", params={"month": month})

    # Candidate links
    def create_candidate_link(self, job_id: str, body: dict[str, Any] | None = None, *, idempotency_key: str | None = None) -> dict[str, str]:
        """A personal link for a candidate with no number: ``{"url", "expiresAt"}``."""
        return self._json("POST", f"/v1/jobs/{_q(job_id)}/candidate-links", body or {}, idem=idempotency_key)

    # Webhooks
    def create_webhook_endpoint(self, endpoint: WebhookEndpointCreate, *, idempotency_key: str | None = None) -> WebhookEndpointCreated:
        """The returned ``secret`` is shown only here; keep it for ``verify_webhook``."""
        return self._json("POST", "/v1/webhook-endpoints", endpoint, idem=idempotency_key)

    def list_webhook_endpoints(self) -> list[WebhookEndpoint]:
        return self._json("GET", "/v1/webhook-endpoints")["endpoints"]

    def update_webhook_endpoint(self, endpoint_id: str, update: WebhookEndpointUpdate, *, idempotency_key: str | None = None) -> WebhookEndpoint:
        """Change the events of an endpoint, or turn a paused one back on with ``{"resume": True}``."""
        return self._json("PATCH", f"/v1/webhook-endpoints/{_q(endpoint_id)}", update, idem=idempotency_key)

    def list_webhook_attempts(self, delivery_id: str) -> list[WebhookAttempt]:
        """Every try of one delivery."""
        return self._json("GET", f"/v1/webhook-deliveries/{_q(delivery_id)}/attempts")["attempts"]

    def delete_webhook_endpoint(self, endpoint_id: str, *, idempotency_key: str | None = None) -> dict[str, bool]:
        return self._json("DELETE", f"/v1/webhook-endpoints/{_q(endpoint_id)}", idem=idempotency_key)

    def list_webhook_deliveries(self, status: str | None = None) -> list[WebhookDelivery]:
        return self._json("GET", "/v1/webhook-deliveries", params={"status": status})["deliveries"]

    def resend_webhook_delivery(self, delivery_id: str, *, idempotency_key: str | None = None) -> WebhookDelivery:
        return self._json("POST", f"/v1/webhook-deliveries/{_q(delivery_id)}/resend", idem=idempotency_key)


class AsyncHRVoice(_Base):
    """Async client; same methods as ``HRVoice``, awaited."""

    def __init__(self, api_key: str, base_url: str, *, transport: httpx.AsyncBaseTransport | None = None, **kw: Any) -> None:
        super().__init__(api_key, base_url, **kw)
        self._http = httpx.AsyncClient(timeout=self._timeout, transport=transport)
        _resources(self)

    async def aclose(self) -> None:
        await self._http.aclose()

    async def __aenter__(self) -> AsyncHRVoice:
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.aclose()

    async def _send(self, method: str, path: str, body: Any = None, params: dict[str, Any] | None = None, idem: str | None = None) -> httpx.Response:
        kw = self._prepare(method, path, body, params, idem)
        attempt = 0
        while True:
            try:
                r = await self._http.request(**kw)
            except httpx.TransportError as e:
                if attempt >= self._retries:
                    raise HRVoiceError(0, None, f"HRVoice request failed: {e}") from e
                await asyncio.sleep(_backoff(attempt))
                attempt += 1
                continue
            if r.is_success:
                return r
            err, wait = self._failure(r, attempt)
            if wait is None:
                raise err
            await asyncio.sleep(wait)
            attempt += 1

    async def _json(self, method: str, path: str, body: Any = None, params: dict[str, Any] | None = None, idem: str | None = None) -> Any:
        return self._body(await self._send(method, path, body, params, idem))

    async def ping(self) -> dict[str, Any]:
        return await self._json("GET", "/v1/ping")

    async def openapi(self) -> dict[str, Any]:
        return await self._json("GET", "/v1/openapi.json")

    async def list_jobs(self) -> list[Job]:
        return (await self._json("GET", "/v1/jobs"))["jobs"]

    async def create_job(self, job: JobCreate, *, idempotency_key: str | None = None) -> Job:
        return await self._json("POST", "/v1/jobs", job, idem=idempotency_key)

    async def get_job(self, job_id: str) -> Job:
        return await self._json("GET", f"/v1/jobs/{_q(job_id)}")

    async def update_job(self, job_id: str, patch: JobPatch, *, idempotency_key: str | None = None) -> Job:
        return await self._json("PATCH", f"/v1/jobs/{_q(job_id)}", patch, idem=idempotency_key)

    async def list_candidates(self, job_id: str, *, limit: int | None = None, cursor: str | None = None) -> dict[str, Any]:
        return await self._json("GET", f"/v1/jobs/{_q(job_id)}/candidates", params={"limit": limit, "cursor": cursor})

    async def add_candidate(self, job_id: str, candidate: CandidateCreate, *, idempotency_key: str | None = None) -> CandidateCreated:
        return await self._json("POST", f"/v1/jobs/{_q(job_id)}/candidates", candidate, idem=idempotency_key)

    async def add_candidates(self, job_id: str, candidates: list[CandidateCreate], *, idempotency_key: str | None = None) -> list[CandidateCreated]:
        return (await self._json("POST", f"/v1/jobs/{_q(job_id)}/candidates", {"candidates": candidates}, idem=idempotency_key))["candidates"]

    async def get_candidate(self, job_id: str, candidate_id: str) -> Candidate:
        return await self._json("GET", f"/v1/jobs/{_q(job_id)}/candidates/{_q(candidate_id)}")

    async def start_call(self, job_id: str, candidate_id: str, *, consent: bool = False, idempotency_key: str | None = None) -> Call:
        return await self._json("POST", f"/v1/jobs/{_q(job_id)}/candidates/{_q(candidate_id)}/calls", {"consent": True} if consent else None, idem=idempotency_key)

    async def get_call(self, call_id: str) -> Call:
        return await self._json("GET", f"/v1/calls/{_q(call_id)}")

    async def get_results(self, job_id: str, candidate_id: str) -> Result:
        return await self._json("GET", f"/v1/jobs/{_q(job_id)}/candidates/{_q(candidate_id)}/results")

    async def get_recording(self, call_id: str) -> tuple[str, bytes]:
        r = await self._send("GET", f"/v1/calls/{_q(call_id)}/recording")
        return r.headers.get("content-type", "application/octet-stream"), r.content

    async def get_usage(self, month: str | None = None) -> Usage:
        return await self._json("GET", "/v1/usage", params={"month": month})

    async def create_candidate_link(self, job_id: str, body: dict[str, Any] | None = None, *, idempotency_key: str | None = None) -> dict[str, str]:
        return await self._json("POST", f"/v1/jobs/{_q(job_id)}/candidate-links", body or {}, idem=idempotency_key)

    async def create_webhook_endpoint(self, endpoint: WebhookEndpointCreate, *, idempotency_key: str | None = None) -> WebhookEndpointCreated:
        return await self._json("POST", "/v1/webhook-endpoints", endpoint, idem=idempotency_key)

    async def list_webhook_endpoints(self) -> list[WebhookEndpoint]:
        return (await self._json("GET", "/v1/webhook-endpoints"))["endpoints"]

    async def update_webhook_endpoint(self, endpoint_id: str, update: WebhookEndpointUpdate, *, idempotency_key: str | None = None) -> WebhookEndpoint:
        return await self._json("PATCH", f"/v1/webhook-endpoints/{_q(endpoint_id)}", update, idem=idempotency_key)

    async def list_webhook_attempts(self, delivery_id: str) -> list[WebhookAttempt]:
        return (await self._json("GET", f"/v1/webhook-deliveries/{_q(delivery_id)}/attempts"))["attempts"]

    async def delete_webhook_endpoint(self, endpoint_id: str, *, idempotency_key: str | None = None) -> dict[str, bool]:
        return await self._json("DELETE", f"/v1/webhook-endpoints/{_q(endpoint_id)}", idem=idempotency_key)

    async def list_webhook_deliveries(self, status: str | None = None) -> list[WebhookDelivery]:
        return (await self._json("GET", "/v1/webhook-deliveries", params={"status": status}))["deliveries"]

    async def resend_webhook_delivery(self, delivery_id: str, *, idempotency_key: str | None = None) -> WebhookDelivery:
        return await self._json("POST", f"/v1/webhook-deliveries/{_q(delivery_id)}/resend", idem=idempotency_key)
