/**
 * Uploading a spreadsheet of people (G2). The file comes as multipart form data (the usual file upload), as
 * text/csv or text/tab-separated-values, or as JSON { fileName, content }.
 *
 *   POST /contact-imports                  the file                         -> { id, columns, sample }  (contacts.create)
 *   POST /contact-imports/:id/preview      { mapping }                      -> counts and the first 20 problems
 *   POST /contact-imports/:id/confirm      { agreed, wording?, listId }     -> { status }; over 500 rows in the background
 *   GET  /contact-imports/:id              progress                         (contacts.read)
 *   GET  /contact-imports/:id/skipped.csv  the rows that were not added     (contacts.create, the person who uploaded or a role that sees numbers)
 */

import { Body, Controller, Get, Header, Inject, Param, Post, Req, StreamableFile } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { OnModuleInit } from '@nestjs/common';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import type { AuditService } from '../audit/audit.service.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { RequirePermission } from '../authz/decorators.js';
import { ApiError } from '../errors.js';
import { AUDIT_SERVICE } from '../tokens.js';
import { CONTACT_IMPORTS } from '../tokens.more.js';
import { parse } from '../validate.js';
import { whoIs } from './contact-http.js';
import { MAX_IMPORT_BYTES, type ContactImports } from './contact-imports.service.js';

const Uuid = z.string().uuid();
const JsonFile = z.object({ fileName: z.string().trim().min(1).max(255).default('contacts.csv'), content: z.string().min(1) }).strict();
const PreviewBody = z.object({ mapping: z.record(z.string().max(200), z.string().max(80).nullable()) }).strict();
const ConfirmBody = z
  .object({
    // No answer, no import: the question is asked once for the whole file (ruling 21).
    agreed: z.boolean({ error: 'Say whether these people agreed to be called.' }),
    wording: z.string().trim().min(3).max(500).optional(),
    purpose: z.enum(['service', 'promotional']).default('service'),
    listId: z.string().uuid().nullable().default(null),
  })
  .strict();

/** The first file in a multipart body: its name and text. */
export function firstFileOf(body: Buffer, contentType: string): { fileName: string; text: string } | null {
  const boundary = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (!boundary) return null;
  const delimiter = Buffer.from(`--${boundary[1] ?? boundary[2]}`);
  let at = body.indexOf(delimiter);
  while (at !== -1) {
    const start = at + delimiter.length;
    const next = body.indexOf(delimiter, start);
    if (next === -1) break;
    const part = body.subarray(start, next);
    const split = part.indexOf('\r\n\r\n');
    const name = split === -1 ? null : /filename="([^"]*)"/i.exec(part.subarray(0, split).toString('utf8'));
    // The part ends with the line break before the next boundary.
    if (name && split !== -1) return { fileName: name[1] || 'contacts.csv', text: part.subarray(split + 4, part.length - 2).toString('utf8') };
    at = next;
  }
  return null;
}

@Controller('contact-imports')
export class ContactImportsController implements OnModuleInit {
  constructor(
    @Inject(CONTACT_IMPORTS) private readonly imports: ContactImports,
    @Inject(AUDIT_SERVICE) private readonly audit: AuditService,
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
  ) {}

  /** Fastify only reads JSON and plain text by itself: teach it the three upload shapes (before the server starts). */
  onModuleInit(): void {
    const fastify = this.host.httpAdapter.getInstance() as FastifyInstance;
    const limit = MAX_IMPORT_BYTES + 64 * 1024;
    if (!fastify.hasContentTypeParser('multipart/form-data')) {
      fastify.addContentTypeParser('multipart/form-data', { parseAs: 'buffer', bodyLimit: limit }, (_req, body, done) => done(null, body));
    }
    for (const type of ['text/csv', 'text/tab-separated-values']) {
      if (!fastify.hasContentTypeParser(type)) fastify.addContentTypeParser(type, { parseAs: 'string', bodyLimit: limit }, (_req, body, done) => done(null, body));
    }
  }

  @RequirePermission('contacts.create')
  @Post()
  async upload(@Req() req: RequestWithAuth, @Body() body: unknown) {
    const { actor } = whoIs(req);
    const type = String(req.headers['content-type'] ?? '');
    let file: { fileName: string; text: string } | null;
    if (Buffer.isBuffer(body)) file = firstFileOf(body, type);
    else if (typeof body === 'string') {
      const name = String(req.headers['x-file-name'] ?? '');
      file = { fileName: name || (type.includes('tab') ? 'contacts.tsv' : 'contacts.csv'), text: body };
    } else {
      const json = parse(JsonFile, body);
      file = { fileName: json.fileName, text: json.content };
    }
    if (!file) throw ApiError.validation([{ field: 'file', message: 'Choose a CSV or TSV file to upload.' }]);
    const saved = await this.imports.upload(actor, file);
    await this.audit.record({
      organizationId: actor.organizationId, actorUserId: actor.userId, eventType: 'contact_import.uploaded',
      resourceType: 'contact_import', resourceId: saved.id, metadata: { rows: saved.totalRows },
    });
    return saved;
  }

  @RequirePermission('contacts.create')
  @Post(':id/preview')
  async preview(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const { actor } = whoIs(req);
    const { mapping } = parse(PreviewBody, body);
    return this.imports.preview(actor, parse(Uuid, id), mapping);
  }

  @RequirePermission('contacts.create')
  @Post(':id/confirm')
  async confirm(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    const { actor } = whoIs(req);
    const input = parse(ConfirmBody, body);
    if (input.agreed && !input.wording) {
      // The words they agreed to are part of the record; asked for, never made up (G10).
      throw ApiError.validation([{ field: 'wording', message: 'Write how these people agreed to be called, for example “Filled in the enquiry form on our website”.' }]);
    }
    const result = await this.imports.confirm(actor, parse(Uuid, id), input);
    await this.audit.record({
      organizationId: actor.organizationId, actorUserId: actor.userId, eventType: 'contact_import.confirmed',
      resourceType: 'contact_import', resourceId: id, metadata: { agreed: input.agreed, rows: result.totalRows },
    });
    return result;
  }

  @RequirePermission('contacts.read')
  @Get(':id')
  async progress(@Req() req: RequestWithAuth, @Param('id') id: string) {
    const { actor } = whoIs(req);
    const found = await this.imports.get(actor, parse(Uuid, id));
    if (!found) throw ApiError.notFound('Import');
    return found;
  }

  @RequirePermission('contacts.create')
  @Get(':id/skipped.csv')
  @Header('Cache-Control', 'private, no-store')
  async skipped(@Req() req: RequestWithAuth, @Param('id') id: string): Promise<StreamableFile> {
    const { actor, fullNumbers } = whoIs(req);
    const csv = await this.imports.skippedCsv(actor, parse(Uuid, id), fullNumbers);
    if (csv === null) throw ApiError.notFound('Import');
    await this.audit.record({ organizationId: actor.organizationId, actorUserId: actor.userId, eventType: 'contact_import.report_downloaded', resourceType: 'contact_import', resourceId: id });
    return new StreamableFile(Buffer.from(csv, 'utf8'), { type: 'text/csv; charset=utf-8', disposition: 'attachment; filename="skipped-rows.csv"' });
  }
}
