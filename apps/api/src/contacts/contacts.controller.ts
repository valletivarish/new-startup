/**
 * People in Contacts (G1, G4 to G9, G14). Phone numbers are masked without candidates.read_pii.
 *
 *   GET    /contacts                 search and filter, newest first   (contacts.read)
 *   POST   /contacts                 add a person, or update the one with that number (contacts.create)
 *   GET    /contacts/:id             (contacts.read)
 *   PATCH  /contacts/:id             (contacts.update)
 *   DELETE /contacts/:id             erase the person                  (contacts.delete)
 *   GET    /contacts/:id/timeline    calls, consent, do-not-call, lists (contacts.read)
 *   POST   /contacts/:id/consent     they agreed, or took it back      (contacts.update)
 *   POST   /contacts/bulk            tag, list or delete many          (contacts.update; delete needs contacts.delete)
 */

import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Database } from '@platform/db';

import type { AuditService } from '../audit/audit.service.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { RequirePermission } from '../authz/decorators.js';
import { ApiError } from '../errors.js';
import { PaginationQuery } from '../pagination.js';
import { AUDIT_SERVICE, DATABASE } from '../tokens.js';
import { CONTACT_EVENTS, RECORDING_STORE } from '../tokens.more.js';
import { snapOne, type ContactEvents } from './contact-events.js';
import type { RecordingStore } from '../providers/own-loop/recordings.js';
import { parse } from '../validate.js';
import { ContactFilter, filterFromQuery } from './contact-filter.js';
import { noteNumbersShown, whoIs } from './contact-http.js';
import { eraseContact } from './contact-erase.js';
import { createContactsService, type ContactsService } from './contacts.service.js';

const Uuid = z.string().uuid();
const Text = (max: number) => z.string().max(max);
const Person = {
  name: Text(200).optional(),
  phone: Text(40).optional(),
  email: Text(320).nullish(),
  language: Text(40).nullish(),
  timeZone: Text(64).nullish(),
  tags: z.array(Text(60)).max(60).optional(),
  fields: z.record(z.string().max(40), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).optional(),
};
const CreateBody = z.object({ ...Person, phone: Text(40) }).strict();
const PatchBody = z.object(Person).strict();
const ConsentBody = z
  .object({
    purpose: z.enum(['service', 'promotional']).default('service'),
    granted: z.boolean(),
    wording: z.string().trim().max(500).optional(),
  })
  .strict();
const BulkBody = z
  .object({
    select: z.union([
      z.object({ ids: z.array(z.string().uuid()).min(1).max(1000) }).strict(),
      z.object({ filter: ContactFilter }).strict(),
    ]),
    action: z.enum(['add_tag', 'remove_tag', 'add_to_list', 'remove_from_list', 'delete']),
    value: z.string().max(80).optional(),
  })
  .strict();
const BULK_DELETE_MAX = 200;

@Controller('contacts')
export class ContactsController {
  private readonly contacts: ContactsService;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(AUDIT_SERVICE) private readonly audit: AuditService,
    @Inject(RECORDING_STORE) private readonly recordings: RecordingStore,
    @Inject(CONTACT_EVENTS) private readonly events: ContactEvents,
  ) {
    this.contacts = createContactsService(database, events);
  }

  @RequirePermission('contacts.read')
  @Get()
  async list(@Req() req: RequestWithAuth, @Query() query: Record<string, unknown>) {
    const { actor, fullNumbers } = whoIs(req);
    const page = parse(PaginationQuery, query);
    const result = await this.contacts.list(actor, filterFromQuery(query), page, fullNumbers);
    if (fullNumbers && result.items.length > 0) await noteNumbersShown(this.audit, req, actor);
    return result;
  }

  @RequirePermission('contacts.read')
  @Get('choices')
  choices(@Req() req: RequestWithAuth) {
    return this.contacts.choices(whoIs(req).actor);
  }

  // Bulk first: "bulk" is not an id.
  @RequirePermission('contacts.update')
  @Post('bulk')
  async bulk(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const { actor, has, fullNumbers } = whoIs(req);
    const { select, action, value } = parse(BulkBody, body);
    if (action === 'delete') {
      if (!has('contacts.delete')) throw ApiError.forbidden();
      const ids = await this.contacts.selectIds(actor, select, fullNumbers, BULK_DELETE_MAX);
      let changed = 0;
      let failed = 0;
      for (const id of ids) {
        try {
          if (await eraseContact({ database: this.database, recordings: this.recordings }, actor, id)) changed += 1;
        } catch {
          failed += 1;
        }
      }
      await this.audit.record({ organizationId: actor.organizationId, actorUserId: actor.userId, eventType: 'contact.bulk_deleted', metadata: { changed, failed } });
      return { changed, failed };
    }
    if (!value) throw ApiError.validation([{ field: 'value', message: action.endsWith('tag') ? 'Say which tag.' : 'Say which list.' }]);
    const changed = await this.contacts.bulk(actor, select, action, value, fullNumbers);
    await this.audit.record({ organizationId: actor.organizationId, actorUserId: actor.userId, eventType: 'contact.bulk_changed', metadata: { action, changed } });
    return { changed };
  }

  @RequirePermission('contacts.create')
  @Post()
  async create(@Req() req: RequestWithAuth, @Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const { actor, fullNumbers } = whoIs(req);
    const input = parse(CreateBody, body);
    const { contact, created } = await this.contacts.create(actor, input, fullNumbers);
    // The same number again is an update (G4): 200, created false.
    reply.status(created ? 201 : 200);
    await this.audit.record({
      organizationId: actor.organizationId, actorUserId: actor.userId, eventType: created ? 'contact.created' : 'contact.updated',
      resourceType: 'contact', resourceId: contact.id,
    });
    return { ...contact, created };
  }

  @RequirePermission('contacts.read')
  @Get(':id/timeline')
  async timeline(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const { actor, has } = whoIs(req);
    const found = await this.contacts.timeline(actor, parse(Uuid, id), {
      transcript: has('calls.read_transcript'),
      recording: has('calls.read_recording'),
    });
    if (!found) throw ApiError.notFound('Person');
    return found;
  }

  @RequirePermission('contacts.read')
  @Get(':id')
  async get(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const { actor, fullNumbers } = whoIs(req);
    const contact = await this.contacts.get(actor, parse(Uuid, id), fullNumbers);
    if (!contact) throw ApiError.notFound('Person');
    if (fullNumbers) await noteNumbersShown(this.audit, req, actor);
    return contact;
  }

  @RequirePermission('contacts.update')
  @Patch(':id')
  async update(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const { actor, fullNumbers } = whoIs(req);
    const patch = parse(PatchBody, body);
    const contact = await this.contacts.update(actor, parse(Uuid, id), patch, fullNumbers);
    if (!contact) throw ApiError.notFound('Person');
    await this.audit.record({ organizationId: actor.organizationId, actorUserId: actor.userId, eventType: 'contact.updated', resourceType: 'contact', resourceId: contact.id });
    return contact;
  }

  @RequirePermission('contacts.delete')
  @Delete(':id')
  async remove(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const { actor } = whoIs(req);
    const contactId = parse(Uuid, id);
    const was = await snapOne(this.database, actor, contactId);
    if (!(await eraseContact({ database: this.database, recordings: this.recordings }, actor, contactId))) throw ApiError.notFound('Person');
    // The log keeps who and when, never the name or number.
    await this.audit.record({ organizationId: actor.organizationId, actorUserId: actor.userId, eventType: 'contact.deleted', resourceType: 'contact', resourceId: contactId });
    if (was) await this.events.emit(actor.organizationId, 'contact.deleted', was);
    return { deleted: true };
  }

  @RequirePermission('contacts.update')
  @Post(':id/consent')
  async consent(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const { actor } = whoIs(req);
    const input = parse(ConsentBody, body);
    const consent = await this.contacts.recordConsent(actor, parse(Uuid, id), input);
    if (!consent) throw ApiError.notFound('Person');
    await this.audit.record({
      organizationId: actor.organizationId, actorUserId: actor.userId, eventType: 'contact.consent_recorded',
      resourceType: 'contact', resourceId: id, metadata: { purpose: input.purpose, granted: input.granted },
    });
    return { purpose: input.purpose, ...consent };
  }
}
