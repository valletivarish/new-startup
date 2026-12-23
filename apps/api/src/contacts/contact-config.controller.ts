/**
 * What a company sets up around its people: its own fields (G5), lists (G6) and saved filters (G8).
 *
 *   GET, POST        /contact-fields          PATCH, DELETE /contact-fields/:id
 *   GET, POST        /contact-lists           PATCH, DELETE /contact-lists/:id
 *   GET, POST        /contact-views           DELETE        /contact-views/:id
 * Reading needs contacts.read, adding contacts.create, changing contacts.update, removing a field or list contacts.delete.
 */

import { Body, Controller, Delete, Get, Inject, Param, Patch, Post } from '@nestjs/common';
import { Req } from '@nestjs/common';
import { z } from 'zod';
import { sql, type Database } from '@platform/db';

import type { AuditService } from '../audit/audit.service.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { RequirePermission } from '../authz/decorators.js';
import { ApiError } from '../errors.js';
import { AUDIT_SERVICE, DATABASE } from '../tokens.js';
import { parse } from '../validate.js';
import { ContactFilter } from './contact-filter.js';
import { whoIs } from './contact-http.js';
import { clean, FIELD_TYPES, RESERVED_FIELD_KEYS } from './contact-values.js';
import { tenantOf } from './contacts.service.js';

const Uuid = z.string().uuid();
const Label = z.string().trim().min(1, 'Give it a name.').max(80).transform(clean);
const Options = z.array(z.string().trim().min(1).max(80)).max(50);
const FieldBody = z
  .object({
    key: z.string().trim().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Use lowercase letters, numbers and underscores, starting with a letter.'),
    label: Label,
    type: z.enum(FIELD_TYPES as [string, ...string[]]),
    options: Options.optional(),
  })
  .strict();
const FieldPatch = z.object({ label: Label.optional(), options: Options.optional() }).strict();
const NameBody = z.object({ name: Label }).strict();
const ViewBody = z.object({ name: Label, filter: ContactFilter }).strict();

const paged = <T>(items: T[]) => ({ items, total: items.length, nextCursor: null });
/** A unique index said no (the driver's error sits inside drizzle's). */
const isDuplicate = (err: unknown) => (err as { cause?: { code?: string } }).cause?.code === '23505';

@Controller()
export class ContactConfigController {
  private readonly tenant: ReturnType<typeof tenantOf>;

  constructor(
    @Inject(DATABASE) database: Database,
    @Inject(AUDIT_SERVICE) private readonly audit: AuditService,
  ) {
    this.tenant = tenantOf(database);
  }

  private note(req: RequestWithAuth, eventType: string, resourceId?: string) {
    const { actor } = whoIs(req);
    return this.audit.record({ organizationId: actor.organizationId, actorUserId: actor.userId, eventType, resourceType: 'contact_setup', ...(resourceId ? { resourceId } : {}) });
  }

  // ---- Own fields ----

  @RequirePermission('contacts.read')
  @Get('contact-fields')
  async fields(@Req() req: RequestWithAuth) {
    const { actor } = whoIs(req);
    const rows = await this.tenant(actor, (tx) =>
      tx.execute<{ id: string; key: string; label: string; type: string; options: string[] }>(sql`
        select id, key, label, type, options from contact_fields where organization_id = ${actor.organizationId} order by created_at, key`),
    );
    return paged(rows);
  }

  @RequirePermission('contacts.create')
  @Post('contact-fields')
  async addField(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const { actor } = whoIs(req);
    const input = parse(FieldBody, body);
    if (RESERVED_FIELD_KEYS.has(input.key)) throw ApiError.validation([{ field: 'key', message: `“${input.key}” is already filled in by every call. Pick another name.` }]);
    const options = [...new Set(input.options ?? [])];
    if (input.type === 'choice' && options.length < 2) throw ApiError.validation([{ field: 'options', message: 'Give at least two choices.' }]);
    try {
      const [row] = await this.tenant(actor, (tx) =>
        tx.execute<{ id: string; key: string; label: string; type: string; options: string[] }>(sql`
          insert into contact_fields (organization_id, key, label, type, options)
          values (${actor.organizationId}, ${input.key}, ${input.label}, ${input.type}, ${JSON.stringify(input.type === 'choice' ? options : [])}::jsonb)
          returning id, key, label, type, options`),
      );
      await this.note(req, 'contact_field.created', row!.id);
      return row;
    } catch (err) {
      if (isDuplicate(err)) throw ApiError.conflict(`You already have a field with the key “${input.key}”.`);
      throw err;
    }
  }

  @RequirePermission('contacts.update')
  @Patch('contact-fields/:id')
  async editField(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const { actor } = whoIs(req);
    const patch = parse(FieldPatch, body);
    const row = await this.tenant(actor, async (tx) => {
      const [field] = await tx.execute<{ type: string }>(sql`select type from contact_fields where id = ${parse(Uuid, id)} and organization_id = ${actor.organizationId}`);
      if (!field) return null;
      if (patch.options && field.type !== 'choice') throw ApiError.validation([{ field: 'options', message: 'Only a field with choices has options.' }]);
      if (patch.options && patch.options.length < 2) throw ApiError.validation([{ field: 'options', message: 'Give at least two choices.' }]);
      const [updated] = await tx.execute<{ id: string; key: string; label: string; type: string; options: string[] }>(sql`
        update contact_fields set
          label = coalesce(${patch.label ?? null}, label),
          options = coalesce(${patch.options ? JSON.stringify([...new Set(patch.options)]) : null}::jsonb, options),
          updated_at = now()
        where id = ${id} and organization_id = ${actor.organizationId}
        returning id, key, label, type, options`);
      return updated ?? null;
    });
    if (!row) throw ApiError.notFound('Field');
    await this.note(req, 'contact_field.updated', row.id);
    return row;
  }

  @RequirePermission('contacts.delete')
  @Delete('contact-fields/:id')
  async removeField(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const { actor } = whoIs(req);
    const fieldId = parse(Uuid, id);
    await this.tenant(actor, async (tx) => {
      const [field] = await tx.execute<{ key: string; label: string }>(sql`select key, label from contact_fields where id = ${fieldId} and organization_id = ${actor.organizationId}`);
      if (!field) throw ApiError.notFound('Field');
      // A call reads {{key}} from the person; taking the field away would leave those words empty (G5).
      const used = await tx.execute<{ name: string; version: number }>(sql`
        select a.name, v.version from agent_versions v join agents a on a.id = v.agent_id
        where v.organization_id = ${actor.organizationId} and v.status = 'published'
          and position(${`{{${field.key}}}`} in v.configuration::text) > 0
        order by a.name`);
      if (used.length > 0) {
        const where = used.map((u) => `${u.name} (version ${u.version})`).join(', ');
        throw ApiError.conflict(`${field.label} is used by the published ${used.length === 1 ? 'version' : 'versions'}: ${where}. Take it out of the words there first.`);
      }
      await tx.execute(sql`update contacts set fields = fields - ${field.key}::text where organization_id = ${actor.organizationId} and fields ? ${field.key}`);
      await tx.execute(sql`delete from contact_fields where id = ${fieldId} and organization_id = ${actor.organizationId}`);
    });
    await this.note(req, 'contact_field.deleted', fieldId);
    return { deleted: true };
  }

  // ---- Lists ----

  @RequirePermission('contacts.read')
  @Get('contact-lists')
  async lists(@Req() req: RequestWithAuth) {
    const { actor } = whoIs(req);
    const rows = await this.tenant(actor, (tx) =>
      tx.execute<{ id: string; name: string; count: number; created_at: string }>(sql`
        select l.id, l.name, l.created_at::text,
               (select count(*)::int from contact_list_members m where m.list_id = l.id and m.organization_id = ${actor.organizationId}) as count
        from contact_lists l where l.organization_id = ${actor.organizationId} order by lower(l.name)`),
    );
    return paged(rows.map((r) => ({ id: r.id, name: r.name, count: r.count, createdAt: new Date(r.created_at).toISOString() })));
  }

  @RequirePermission('contacts.create')
  @Post('contact-lists')
  async addList(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const { actor } = whoIs(req);
    const { name } = parse(NameBody, body);
    try {
      const [row] = await this.tenant(actor, (tx) =>
        tx.execute<{ id: string; name: string }>(sql`
          insert into contact_lists (organization_id, name, created_by_user_id)
          values (${actor.organizationId}, ${name}, (select id from users where id = ${actor.userId}::uuid)) returning id, name`),
      );
      await this.note(req, 'contact_list.created', row!.id);
      return { ...row, count: 0 };
    } catch (err) {
      if (isDuplicate(err)) throw ApiError.conflict(`You already have a list called “${name}”.`);
      throw err;
    }
  }

  @RequirePermission('contacts.update')
  @Patch('contact-lists/:id')
  async renameList(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const { actor } = whoIs(req);
    const { name } = parse(NameBody, body);
    try {
      const [row] = await this.tenant(actor, (tx) =>
        tx.execute<{ id: string; name: string }>(sql`
          update contact_lists set name = ${name}, updated_at = now()
          where id = ${parse(Uuid, id)} and organization_id = ${actor.organizationId} returning id, name`),
      );
      if (!row) throw ApiError.notFound('List');
      await this.note(req, 'contact_list.renamed', row.id);
      return row;
    } catch (err) {
      if (isDuplicate(err)) throw ApiError.conflict(`You already have a list called “${name}”.`);
      throw err;
    }
  }

  // Deleting a list never deletes people. A list a campaign still uses (a draft up to a paused one) is kept, and the campaign is named (G6).
  @RequirePermission('contacts.delete')
  @Delete('contact-lists/:id')
  async removeList(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const { actor } = whoIs(req);
    const listId = parse(Uuid, id);
    const rows = await this.tenant(actor, async (tx) => {
      // The list row is locked first, so a campaign that picks this list at the same moment is either seen below or waits.
      const found = await tx.execute(sql`select 1 from contact_lists where id = ${listId} and organization_id = ${actor.organizationId} for update`);
      if (found.length === 0) return [];
      const using = await tx.execute<{ name: string }>(sql`
        select c.name from campaign_lists cl join campaigns c on c.id = cl.campaign_id
        where cl.list_id = ${listId} and cl.organization_id = ${actor.organizationId} and c.state in ('draft', 'scheduled', 'running', 'paused')
        order by c.created_at limit 1`);
      if (using[0]) throw ApiError.conflict(`This list is used by the campaign “${using[0].name}”. Take it out of the campaign, or finish or cancel the campaign, then delete the list.`);
      return tx.execute(sql`delete from contact_lists where id = ${listId} and organization_id = ${actor.organizationId} returning id`);
    });
    if (rows.length === 0) throw ApiError.notFound('List');
    await this.note(req, 'contact_list.deleted', id);
    return { deleted: true };
  }

  // ---- Saved filters ----

  @RequirePermission('contacts.read')
  @Get('contact-views')
  async views(@Req() req: RequestWithAuth) {
    const { actor } = whoIs(req);
    const rows = await this.tenant(actor, (tx) =>
      tx.execute<{ id: string; name: string; filter: unknown }>(sql`
        select id, name, filter from contact_views where organization_id = ${actor.organizationId} order by lower(name)`),
    );
    return paged(rows);
  }

  @RequirePermission('contacts.create')
  @Post('contact-views')
  async addView(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const { actor } = whoIs(req);
    const { name, filter } = parse(ViewBody, body);
    try {
      const [row] = await this.tenant(actor, (tx) =>
        tx.execute<{ id: string; name: string; filter: unknown }>(sql`
          insert into contact_views (organization_id, name, filter, created_by_user_id)
          values (${actor.organizationId}, ${name}, ${JSON.stringify(filter)}::jsonb, (select id from users where id = ${actor.userId}::uuid))
          returning id, name, filter`),
      );
      await this.note(req, 'contact_view.created', row!.id);
      return row;
    } catch (err) {
      if (isDuplicate(err)) throw ApiError.conflict(`You already saved a filter called “${name}”.`);
      throw err;
    }
  }

  @RequirePermission('contacts.update')
  @Delete('contact-views/:id')
  async removeView(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const { actor } = whoIs(req);
    const rows = await this.tenant(actor, (tx) =>
      tx.execute(sql`delete from contact_views where id = ${parse(Uuid, id)} and organization_id = ${actor.organizationId} returning id`),
    );
    if (rows.length === 0) throw ApiError.notFound('Filter');
    await this.note(req, 'contact_view.deleted', id);
    return { deleted: true };
  }
}
