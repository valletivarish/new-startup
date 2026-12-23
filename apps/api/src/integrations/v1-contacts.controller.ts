/**
 * Public /v1 people and lists (BRD 05 section 4.4). The same upsert, consent and opt-out rules the app uses;
 * a phone number or email is returned only to a key that holds candidates.read_pii, and every such read is logged.
 */

import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { sql, withTenantContext, type Database } from '@platform/db';
import { z } from 'zod';

import type { AuditService } from '../audit/audit.service.js';
import { RequirePermission } from '../authz/decorators.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { noteNumbersShown } from '../contacts/contact-http.js';
import { eraseContact } from '../contacts/contact-erase.js';
import { createSuppressions, type SuppressionsService } from '../contacts/suppressions.service.js';
import { ApiError } from '../errors.js';
import type { RecordingStore } from '../providers/own-loop/recordings.js';
import { AUDIT_SERVICE, DATABASE } from '../tokens.js';
import { CONTACT_EVENTS, RECORDING_STORE } from '../tokens.more.js';
import { snapOne, type ContactEvents } from '../contacts/contact-events.js';
import { parse } from '../validate.js';
import { withIdempotency } from './idempotency.js';
import { queryText, V1Page, v1Actor, withPublicErrors } from './v1-common.js';
import { createV1Contacts, type V1Contacts } from './v1-contacts.service.js';
import { V1ContactBatch, V1ContactCreate, V1ContactPatch, V1ListCreate, V1ListMembers, V1OptOut } from './v1-schemas.js';

const Id = z.string().uuid();
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const ListQuery = V1Page.extend({
  phone: queryText(40).optional(),
  email: queryText(320).optional(),
  externalId: queryText(200).optional(),
  listId: Id.optional(),
  tag: queryText(40).optional(),
  optedOut: bool.optional(),
});

@Controller('v1')
export class V1ContactsController {
  private readonly contacts: V1Contacts;
  private readonly suppressions: SuppressionsService;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(AUDIT_SERVICE) private readonly audit: AuditService,
    @Inject(RECORDING_STORE) private readonly recordings: RecordingStore,
    @Inject(CONTACT_EVENTS) private readonly events: ContactEvents,
  ) {
    this.contacts = createV1Contacts(database, events);
    this.suppressions = createSuppressions(database, events);
  }

  private pii = (req: RequestWithAuth) => v1Actor(req).has('candidates.read_pii');

  /** Showing a number or email is a sensitive read: it goes in the activity log, as on the People page. */
  private async shown(req: RequestWithAuth, any: boolean) {
    if (any && this.pii(req)) await noteNumbersShown(this.audit, req, v1Actor(req));
  }

  @Post('contacts')
  @RequirePermission('contacts.create')
  async create(@Req() req: RequestWithAuth, @Res({ passthrough: true }) reply: FastifyReply, @Body() body: unknown) {
    const a = v1Actor(req);
    const batch = typeof body === 'object' && body !== null && 'contacts' in body;
    const inputs = batch ? parse(V1ContactBatch, body).contacts : [parse(V1ContactCreate, body)];
    const out = await withIdempotency(this.database, a, req, async () => {
      const saved = await withPublicErrors(() => this.contacts.create(a, inputs, this.pii(req)));
      for (const s of saved) {
        await this.audit.record({
          organizationId: a.organizationId, actorUserId: a.userId, eventType: s.created ? 'contact.created' : 'contact.updated',
          resourceType: 'contact', resourceId: s.contact.id, metadata: { apiKeyId: a.apiKeyId, source: 'api' },
        });
      }
      const rows = saved.map((s) => ({ ...s.contact, created: s.created }));
      return batch
        ? { status: 201, body: { contacts: rows } }
        : { status: rows[0]!.created ? 201 : 200, body: rows[0]! };
    });
    void reply.status(out.status);
    await this.shown(req, true);
    return out.body;
  }

  @Get('contacts')
  @RequirePermission('contacts.read')
  async list(@Req() req: RequestWithAuth, @Query() query: Record<string, unknown>) {
    const a = v1Actor(req);
    const q = parse(ListQuery, query);
    // Searching by number or email would tell a key without read_pii who is in the list.
    if ((q.phone || q.email) && !a.has('candidates.read_pii')) {
      throw ApiError.forbidden('Searching by phone or email needs a key that may read contact details.');
    }
    const page = await this.contacts.list(a, q, this.pii(req));
    await this.shown(req, page.contacts.length > 0);
    return page;
  }

  @Get('contacts/:id')
  @RequirePermission('contacts.read')
  async get(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const contact = await this.contacts.get(v1Actor(req), parse(Id, id), this.pii(req));
    if (!contact) throw ApiError.notFound('Contact');
    await this.shown(req, true);
    return contact;
  }

  @Patch('contacts/:id')
  @RequirePermission('contacts.update')
  async patch(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const a = v1Actor(req);
    const contact = await withPublicErrors(() => this.contacts.patch(a, parse(Id, id), parse(V1ContactPatch, body), this.pii(req)));
    if (!contact) throw ApiError.notFound('Contact');
    await this.audit.record({
      organizationId: a.organizationId, actorUserId: a.userId, eventType: 'contact.updated',
      resourceType: 'contact', resourceId: contact.id, metadata: { apiKeyId: a.apiKeyId, source: 'api' },
    });
    await this.shown(req, true);
    return contact;
  }

  @Delete('contacts/:id')
  @HttpCode(204)
  @RequirePermission('contacts.delete')
  async remove(@Req() req: RequestWithAuth, @Param('id') rawId: string): Promise<void> {
    const a = v1Actor(req);
    const id = parse(Id, rawId);
    if (!(await this.contacts.inRealm(a, id))) throw ApiError.notFound('Contact');
    // Read before the erase and before the practice mark goes, so the event knows which kind of person it was.
    const was = await snapOne(this.database, a, id);
    if (!(await eraseContact({ database: this.database, recordings: this.recordings }, a, id))) throw ApiError.notFound('Contact');
    await withTenantContext(this.database.db, a, (tx) =>
      tx.execute(sql`delete from api_practice_objects where kind = 'contact' and object_id = ${id} and organization_id = ${a.organizationId}`),
    );
    if (was) await this.events.emit(a.organizationId, 'contact.deleted', was);
    // The log keeps who and when, never the name or number.
    await this.audit.record({
      organizationId: a.organizationId, actorUserId: a.userId, eventType: 'contact.erased_by_api',
      resourceType: 'contact', resourceId: id, metadata: { apiKeyId: a.apiKeyId, source: 'api' },
    });
  }

  @Post('contacts/:id/opt-out')
  @HttpCode(200)
  @RequirePermission('contacts.update')
  async optOut(@Req() req: RequestWithAuth, @Param('id') rawId: string, @Body() body?: unknown) {
    const a = v1Actor(req);
    const id = parse(Id, rawId);
    const { note } = parse(V1OptOut, body ?? {});
    const phone = await this.contacts.phoneOf(a, id);
    if (!phone) throw ApiError.notFound('Contact');
    // The number goes on the company's do-not-call list, consent is taken back and queued calls are cancelled; repeating changes nothing.
    const saved = await this.suppressions.add(a, { phone, note: note ?? null, source: 'api' });
    await this.audit.record({
      organizationId: a.organizationId, actorUserId: a.userId, eventType: 'contact.opted_out_by_api',
      resourceType: 'contact', resourceId: id, metadata: { apiKeyId: a.apiKeyId, source: 'api' },
    });
    return { contactId: id, optedOut: true, at: new Date(saved.suppression.createdAt).toISOString() };
  }

  @Get('lists')
  @RequirePermission('contacts.read')
  lists(@Req() req: RequestWithAuth, @Query() query: Record<string, unknown>) {
    return this.contacts.lists(v1Actor(req), parse(V1Page, query));
  }

  @Post('lists')
  @RequirePermission('contacts.create')
  async createList(@Req() req: RequestWithAuth, @Res({ passthrough: true }) reply: FastifyReply, @Body() body: unknown) {
    const a = v1Actor(req);
    const { name } = parse(V1ListCreate, body);
    const out = await withIdempotency(this.database, a, req, async () => ({ status: 201, body: await this.contacts.createList(a, name) }));
    void reply.status(out.status);
    return out.body;
  }

  @Post('lists/:id/members')
  @HttpCode(200)
  @RequirePermission('contacts.update')
  async addMembers(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const added = await this.contacts.addMembers(v1Actor(req), parse(Id, id), parse(V1ListMembers, body).contactIds);
    if (!added) throw ApiError.notFound('List');
    return added;
  }

  @Delete('lists/:id/members/:contactId')
  @HttpCode(204)
  @RequirePermission('contacts.update')
  async removeMember(@Req() req: RequestWithAuth, @Param('id') id: string, @Param('contactId') contactId: string): Promise<void> {
    if (!(await this.contacts.removeMember(v1Actor(req), parse(Id, id), parse(Id, contactId)))) throw ApiError.notFound('List');
  }
}
