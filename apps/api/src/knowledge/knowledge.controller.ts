/**
 * Knowledge endpoints.
 *
 * Every route declares one permission; a foreign id is a 404. The organization comes
 * from the session (`actorOf(req)`), never from the request body.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { z } from 'zod';

import { RequirePermission } from '../authz/decorators.js';
import { requireOrganization } from '../authz/auth-context.js';
import type { RequestWithAuth } from '../authz/authz.guard.js';
import { ApiError } from '../errors.js';
import { parse } from '../validate.js';
import { KNOWLEDGE_SERVICE } from '../tokens.more.js';
import type { KnowledgeService } from './knowledge.service.js';
import { MAX_DOCUMENT_BYTES } from './formats.js';

function actorOf(req: RequestWithAuth) {
  const ctx = requireOrganization(
    req.authContext ??
      (() => {
        throw ApiError.unauthorized();
      })(),
  );
  return {
    organizationId: ctx.organization.organizationId,
    userId: ctx.userId,
  };
}

const Uuid = z.string().uuid();

const CreateSource = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).optional(),
  type: z.enum(['file', 'text', 'faq', 'url_reference']).optional(),
});

const UpdateSource = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
});

/** Base64 expands ~4/3; keep headroom under Nest body limits. */
const MAX_CONTENT_CHARS = Math.ceil((MAX_DOCUMENT_BYTES * 4) / 3) + 1024;

const CreateDocument = z.object({
  sourceId: z.string().uuid(),
  name: z.string().trim().min(1).max(255),
  // Accept any declared type here so `validateUpload` can explain the
  // rejection in business language rather than a schema enum.
  contentType: z.string().trim().min(1).max(160),
  // Bounded here as well as in validateUpload: reject an oversized body
  // before it is decoded rather than after.
  content: z.string().min(1).max(MAX_CONTENT_CHARS),
  contentEncoding: z.enum(['utf8', 'base64']).optional(),
});

const RenameDocument = z.object({ name: z.string().trim().min(1).max(255) });

const ReplaceDocument = z.object({
  name: z.string().trim().min(1).max(255),
  contentType: z.string().trim().min(1).max(160),
  content: z.string().min(1).max(MAX_CONTENT_CHARS),
  contentEncoding: z.enum(['utf8', 'base64']).optional(),
});

const VersionParam = z.coerce.number().int().min(1).max(1_000_000);

const Question = z.object({
  question: z.string().trim().min(3, 'Write the question in at least 3 characters.').max(300, 'A question can be up to 300 characters.'),
  answer: z.string().trim().min(1, 'Write the answer.').max(2000, 'An answer can be up to 2,000 characters.'),
});
const UpdateQuestion = Question.partial().refine((v) => v.question !== undefined || v.answer !== undefined, 'Nothing to change.');

const Refresh = z.enum(['manual', 'daily', 'weekly']);
const AddWebsite = z.object({
  name: z.string().trim().min(2).max(120),
  url: z.string().trim().min(1).max(2000),
  scope: z.enum(['page', 'site']),
  refresh: Refresh.default('manual'),
});

const Ask = z.object({
  question: z.string().trim().min(1, 'Type a question.').max(300),
  agentId: z.string().uuid().optional(),
  sourceId: z.string().uuid().optional(),
});

@Controller('knowledge')
export class KnowledgeController {
  constructor(
    @Inject(KNOWLEDGE_SERVICE) private readonly knowledge: KnowledgeService,
  ) {}

  // ---- Sources ------------------------------------------------------------

  @RequirePermission('knowledge.read')
  @Get('sources')
  async listSources(@Req() req: RequestWithAuth) {
    return { sources: await this.knowledge.listSources(actorOf(req)) };
  }

  @RequirePermission('knowledge.create')
  @Post('sources')
  async createSource(@Req() req: RequestWithAuth, @Body() body: unknown) {
    return this.knowledge.createSource(actorOf(req), parse(CreateSource, body));
  }

  @RequirePermission('knowledge.read')
  @Get('sources/:id')
  async getSource(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.knowledge.getSource(actorOf(req), parse(Uuid, id));
  }

  @RequirePermission('knowledge.update')
  @Patch('sources/:id')
  async updateSource(
    @Req() req: RequestWithAuth,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.knowledge.updateSource(
      actorOf(req),
      parse(Uuid, id),
      parse(UpdateSource, body),
    );
    return { updated: true };
  }

  @RequirePermission('knowledge.delete')
  @Delete('sources/:id')
  async deleteSource(@Req() req: RequestWithAuth, @Param('id') id: string) {
    await this.knowledge.deleteSource(actorOf(req), parse(Uuid, id));
    return { deleted: true };
  }

  // ---- Documents ----------------------------------------------------------

  @RequirePermission('knowledge.read')
  @Get('documents')
  async listDocuments(
    @Req() req: RequestWithAuth,
    @Query('sourceId') sourceId?: string,
  ) {
    const filter = sourceId ? parse(Uuid, sourceId) : undefined;
    return { documents: await this.knowledge.listDocuments(actorOf(req), filter) };
  }

  @RequirePermission('knowledge.create')
  @Post('documents')
  async createDocument(@Req() req: RequestWithAuth, @Body() body: unknown) {
    return this.knowledge.createDocument(actorOf(req), parse(CreateDocument, body));
  }

  @RequirePermission('knowledge.read')
  @Get('documents/:id')
  async getDocument(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.knowledge.getDocument(actorOf(req), parse(Uuid, id));
  }

  @RequirePermission('knowledge.delete')
  @Delete('documents/:id')
  async deleteDocument(@Req() req: RequestWithAuth, @Param('id') id: string) {
    await this.knowledge.deleteDocument(actorOf(req), parse(Uuid, id));
    return { deleted: true };
  }

  /** Re-indexing is `knowledge.reindex` — distinct from editing content. */
  @RequirePermission('knowledge.reindex')
  @Post('documents/:id/reindex')
  async reindex(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.knowledge.reindexDocument(actorOf(req), parse(Uuid, id));
  }

  @RequirePermission('knowledge.update')
  @Patch('documents/:id')
  async renameDocument(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    await this.knowledge.renameDocument(actorOf(req), parse(Uuid, id), parse(RenameDocument, body).name);
    return { updated: true };
  }

  // ---- Versions -----------------------------------------------------------

  @RequirePermission('knowledge.update')
  @Post('documents/:id/replace')
  async replaceDocument(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.knowledge.replaceDocument(actorOf(req), parse(Uuid, id), parse(ReplaceDocument, body));
  }

  @RequirePermission('knowledge.read')
  @Get('documents/:id/versions')
  async listVersions(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return { versions: await this.knowledge.listVersions(actorOf(req), parse(Uuid, id)) };
  }

  @RequirePermission('knowledge.update')
  @Post('documents/:id/versions/:version/restore')
  async restoreVersion(@Req() req: RequestWithAuth, @Param('id') id: string, @Param('version') version: string) {
    return this.knowledge.restoreVersion(actorOf(req), parse(Uuid, id), parse(VersionParam, version));
  }

  // ---- Questions and answers ---------------------------------------------

  @RequirePermission('knowledge.read')
  @Get('sources/:id/questions')
  async listQuestions(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return { questions: await this.knowledge.listQuestions(actorOf(req), parse(Uuid, id)) };
  }

  @RequirePermission('knowledge.create')
  @Post('sources/:id/questions')
  async addQuestion(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.knowledge.addQuestion(actorOf(req), parse(Uuid, id), parse(Question, body));
  }

  @RequirePermission('knowledge.update')
  @Patch('questions/:id')
  async updateQuestion(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    await this.knowledge.updateQuestion(actorOf(req), parse(Uuid, id), parse(UpdateQuestion, body));
    return { updated: true };
  }

  @RequirePermission('knowledge.delete')
  @Delete('questions/:id')
  async deleteQuestion(@Req() req: RequestWithAuth, @Param('id') id: string) {
    await this.knowledge.deleteQuestion(actorOf(req), parse(Uuid, id));
    return { deleted: true };
  }

  // ---- Websites -----------------------------------------------------------

  @RequirePermission('knowledge.create')
  @Post('websites')
  async addWebsite(@Req() req: RequestWithAuth, @Body() body: unknown) {
    return this.knowledge.addWebsite(actorOf(req), parse(AddWebsite, body));
  }

  @RequirePermission('knowledge.read')
  @Get('websites/:id')
  async getWebsite(@Req() req: RequestWithAuth, @Param('id') id: string) {
    return this.knowledge.getWebsite(actorOf(req), parse(Uuid, id));
  }

  @RequirePermission('knowledge.update')
  @Patch('websites/:id')
  async updateWebsite(@Req() req: RequestWithAuth, @Param('id') id: string, @Body() body: unknown) {
    await this.knowledge.updateWebsite(actorOf(req), parse(Uuid, id), parse(z.object({ refresh: Refresh }), body));
    return { updated: true };
  }

  /** Reading the site again is `knowledge.reindex`, like re-reading a file. */
  @RequirePermission('knowledge.reindex')
  @Post('websites/:id/refresh')
  async refreshWebsite(@Req() req: RequestWithAuth, @Param('id') id: string) {
    await this.knowledge.refreshWebsite(actorOf(req), parse(Uuid, id));
    return { started: true };
  }

  // ---- Ask your documents -------------------------------------------------

  @RequirePermission('knowledge.read')
  @Post('ask')
  async ask(@Req() req: RequestWithAuth, @Body() body: unknown) {
    return this.knowledge.ask(actorOf(req), parse(Ask, body));
  }
}
