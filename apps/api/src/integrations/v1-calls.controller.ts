/** Public /v1 calls: queue a screen for a candidate, then poll its status. */

import { Body, Controller, Get, Header, Inject, Param, Post, Query, Req, Res, StreamableFile } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { sql, withTenantContext, type Database } from '@platform/db';
import type { VoiceSessionService } from '../providers/elevenlabs/voice-session.service.js';

import { RequirePermission } from '../authz/decorators.js';
import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { ApiError } from '../errors.js';
import { DATABASE, ENV } from '../tokens.js';
import { AGENT_CALLS_SERVICE, CALL_REQUESTS_SERVICE, CONTACT_EVENTS, VOICE_SESSION_SERVICE } from '../tokens.more.js';
import type { ContactEvents } from '../contacts/contact-events.js';
import { parse } from '../validate.js';
import type { AgentCallsService } from '../calls/agent-calls.service.js';
import type { Env } from '../config.js';
import type { CallRequestsService } from './call-requests.service.js';
import { withIdempotency } from './idempotency.js';
import { createCallReads, refuseBadWindow, type CallReads } from './v1-call-reads.js';
import { assertInRealm, V1Page, v1Actor, withPublicErrors } from './v1-common.js';
import { createV1Contacts, type V1Contacts } from './v1-contacts.service.js';
import { V1CallCreate, V1CallToContact } from './v1-schemas.js';

const Id = z.string().uuid();

function actorOf(req: RequestWithAuth) {
  const ctx = requireOrganization(
    req.authContext ?? (() => { throw ApiError.unauthorized(); })(),
  );
  const perms = ctx.organization.permissions;
  return {
    organizationId: ctx.organization.organizationId,
    userId: ctx.userId,
    apiKeyId: ctx.apiKey?.id ?? null,
    isTest: ctx.apiKey?.mode === 'test',
    allowTranscript: perms.has('calls.read_transcript'),
    allowRecording: perms.has('calls.read_recording'),
  };
}

const iso = z.iso.datetime({ offset: true }).transform((d) => new Date(d));
const ListQuery = V1Page.extend({
  from: iso.optional(),
  to: iso.optional(),
  status: z.enum(['queued', 'scheduled', 'placing', 'placed', 'completed', 'skipped', 'failed', 'cancelled']).optional(),
  agentId: Id.optional(),
  contactId: Id.optional(),
  campaignId: Id.optional(),
  direction: z.enum(['outbound', 'inbound']).optional(),
});
const MAX_AHEAD_MS = 30 * 86_400_000;

@Controller('v1')
export class V1CallsController {
  private readonly reads: CallReads;
  private readonly contacts: V1Contacts;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(CALL_REQUESTS_SERVICE) private readonly calls: CallRequestsService,
    @Inject(VOICE_SESSION_SERVICE) private readonly voice: VoiceSessionService,
    @Inject(AGENT_CALLS_SERVICE) private readonly agentCalls: AgentCallsService,
    @Inject(ENV) env: Env,
    @Inject(CONTACT_EVENTS) events: ContactEvents,
  ) {
    this.reads = createCallReads({ database, apiUrl: env.API_URL });
    this.contacts = createV1Contacts(database, events);
  }

  /** An assistant calls one person. The call gate, limits and minutes are the app's own (calls/agent-calls.service.ts). */
  @Post('calls')
  @RequirePermission('calls.initiate')
  async place(@Req() req: RequestWithAuth, @Res({ passthrough: true }) reply: FastifyReply, @Body() body: unknown) {
    const input = parse(V1CallToContact, body);
    const a = v1Actor(req);
    const errors: { field: string; message: string }[] = [];
    if ((input.contactId === undefined) === (input.to === undefined)) {
      errors.push({ field: 'contactId', message: 'Send exactly one of contactId or to.' });
    }
    if (input.to !== undefined) {
      if (!input.countryCode) errors.push({ field: 'countryCode', message: 'Say the country code when you send a phone number.' });
      if (!input.consent) errors.push({ field: 'consent', message: 'Say that the person agreed to be called when you send a phone number.' });
    }
    if (Object.keys(input.variables ?? {}).length > 20) errors.push({ field: 'variables', message: 'Up to 20 variables.' });
    if (Object.keys(input.metadata ?? {}).length > 10) errors.push({ field: 'metadata', message: 'Up to 10 metadata pairs.' });
    const notBefore = input.notBefore ? new Date(input.notBefore) : null;
    if (notBefore && notBefore.getTime() > Date.now() + MAX_AHEAD_MS) errors.push({ field: 'notBefore', message: 'Choose a time within the next 30 days.' });
    if (errors.length) throw ApiError.validation(errors);

    const out = await withIdempotency(this.database, a, req, async () => {
      await withPublicErrors(() => this.contacts.tenant(a, (tx) => assertInRealm(tx, a, 'agent', 'agents', input.agentId, 'Agent')));
      let contactId = input.contactId;
      if (input.to !== undefined) {
        const saved = await withPublicErrors(() =>
          this.contacts.create(a, [{ phone: input.to!, countryCode: input.countryCode!, fullName: input.fullName ?? '', consent: input.consent! }], false),
        );
        contactId = saved[0]!.contact.id;
      } else {
        await this.contacts.tenant(a, (tx) => assertInRealm(tx, a, 'contact', 'contacts', input.contactId!, 'Contact'));
      }
      const queued = await withPublicErrors(() =>
        this.agentCalls.request(a, input.agentId, contactId!, {
          ...(notBefore ? { notBefore } : {}),
          api: { keyId: a.apiKeyId, practice: a.practice, variables: input.variables, metadata: input.metadata },
        }),
      );
      const call = await this.reads.get(a, queued.id, { transcript: false, recording: false });
      return { status: 202, body: call! };
    });
    void reply.status(out.status);
    return out.body;
  }

  /** Calls in the key's realm (live or practice), newest first: calls to contacts and recruitment calls together. */
  @Get('calls')
  @RequirePermission('calls.read')
  async list(@Req() req: RequestWithAuth, @Query() query: Record<string, unknown>) {
    const a = v1Actor(req);
    const q = parse(ListQuery, query);
    refuseBadWindow(q.from, q.to);
    return this.reads.list(a, q, { transcript: a.has('calls.read_transcript'), recording: a.has('calls.read_recording') });
  }

  @Post('jobs/:jobId/candidates/:id/calls')
  @RequirePermission('calls.initiate')
  async create(
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('jobId') rawJobId: string,
    @Param('id') rawId: string,
    @Body() body?: unknown,
  ) {
    const { consent } = parse(V1CallCreate, body ?? {});
    const jobId = parse(Id, rawJobId);
    const candidateId = parse(Id, rawId);
    const a = actorOf(req);
    const out = await withIdempotency(this.database, a, req, async () => ({
      status: 202,
      body: await this.calls.request(a, { jobId, candidateId, source: 'api', ...(consent ? { consent } : {}) }),
    }));
    void reply.status(out.status);
    return out.body;
  }

  @Get('calls/:id')
  @RequirePermission('calls.read')
  async get(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const callId = parse(Id, id);
    const a = v1Actor(req);
    // A call to a contact is read here; anything else is a recruitment call, exactly as before.
    const call = await this.reads.get(a, callId, { transcript: a.has('calls.read_transcript'), recording: a.has('calls.read_recording') });
    return call ?? this.calls.get(actorOf(req), callId);
  }

  /** Recording audio. `id` is the call request id, or a voice session id for dashboard calls. */
  @Get('calls/:id/recording')
  @RequirePermission('calls.read_recording')
  @Header('Cache-Control', 'private, no-store')
  async recording(@Req() req: RequestWithAuth, @Param('id') rawId: string) {
    const id = parse(Id, rawId);
    const a = actorOf(req);
    // A practice key reaches only practice calls and a live key only live ones, as for the call itself (N11).
    const practice = v1Actor(req).practice;
    const rows = await withTenantContext(
      this.database.db,
      { organizationId: a.organizationId, userId: a.userId },
      (tx) =>
        tx.execute<{ voice_session_id: string | null; is_test: boolean }>(sql`
          select voice_session_id, is_test from call_requests
          where id = ${id} and organization_id = ${a.organizationId}
          union all
          select id, is_test from voice_sessions
          where id = ${id} and organization_id = ${a.organizationId}
          limit 1
        `),
    );
    const row = rows[0];
    if (row && row.is_test !== practice) throw ApiError.notFound('Call recording');
    const vsId = row ? row.voice_session_id : id;
    if (!vsId) throw ApiError.notFound('Call recording');
    const audio = await this.voice.getVoiceSessionRecording(a, vsId);
    return new StreamableFile(audio.body, { type: audio.contentType, disposition: 'inline' });
  }
}
