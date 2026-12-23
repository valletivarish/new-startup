/**
 * Website import (BRD I3).
 *
 * One page, or the pages of the same site up to 50 and 2 levels deep. https only, robots.txt followed, a page over
 * 2 MB skipped and listed. Every request, and every hop of a redirect, goes through net/safe-fetch (public
 * addresses only, connecting to the address that was checked). A page becomes a document of its own: its text is
 * stored like an uploaded text file, so versions, restore, search and delete work on it unchanged.
 *
 * A page is outside text: it is information and never instructions. It is cleaned (html-text.ts), indexed like any
 * document, and reaches the assistant only fenced as untrusted data (look_up's passages, the prompt's documents).
 */

import { createHash } from 'node:crypto';
import { sql, withTenantContext, type Database } from '@platform/db';
import type { ObjectStorage } from '@platform/providers';
import type { Logger } from 'pino';

import type { AuditService } from '../audit/audit.service.js';
import type { WebsiteJob } from '../jobs/queue.js';
import type { SafeFetchRequest, SafeFetchResult } from '../net/safe-fetch.js';
import { forbidsIndexing, parseHtml } from './html-text.js';
import { robotsAllows, ROBOTS_AGENT } from './robots.js';
import { eraseDocumentData } from './versions.js';

export const MAX_PAGES = 50;
export const MAX_DEPTH = 2;
export const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const PAGE_TIMEOUT_MS = 10_000;
const TOTAL_TIME_MS = 10 * 60_000;
const MAX_HOPS = 5;
const ROBOTS_BYTES = 512 * 1024;
const MAX_LISTED = 100;
/** A read that has run this long without finishing is taken to be dead, and may be started again. */
const STALE_READING_MINUTES = 30;

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];
type SafeFetch = (r: SafeFetchRequest) => Promise<SafeFetchResult>;

export interface Skipped {
  url: string;
  reason: string;
}
export interface CrawledPage {
  /** The address it was asked for (what the document is known by). */
  url: string;
  title: string;
  text: string;
}
export interface CrawlResult {
  pages: CrawledPage[];
  skipped: Skipped[];
  /** Addresses that answered "not found" or "gone": a document made from one before is removed. */
  gone: string[];
  /** Addresses the site now asks not to be read (robots or noindex): a document made from one before is removed too. */
  forbidden: string[];
  /** Set when nothing could be read, in a sentence for the screen. */
  failure: string | null;
}

const WHY: Record<string, string> = {
  bad_address: 'This is not an address that can be read (it must start with https://).',
  not_public: 'That address is not public.',
  timed_out: 'The site took too long to answer.',
  unreachable: 'The site could not be reached.',
  too_large: 'Larger than 2 MB, so it was skipped.',
  redirect: 'It sent us around in circles.',
  away: 'It points to another site, which is not read.',
};
const ROBOTS_NO = 'The site asks not to be read here (robots).';
const NOT_A_PAGE = new RegExp('\\.(?:pdf|docx?|pptx?|xlsx?|zip|gz|png|jpe?g|gif|webp|svg|ico|mp[34]|mov|avi|css|js|json|xml|txt|csv)$', 'i');

/** An address without its fragment, or null when it is not a web address. */
function clean(raw: string, base?: string): URL | null {
  try {
    const url = new URL(raw, base);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

/**
 * Reads a site. `allowOtherPorts` is for tests and the practice setup (a local server on its own port over http);
 * safe-fetch itself decides what is public and what scheme and port are allowed.
 */
export async function crawlSite(
  safeFetch: SafeFetch,
  startUrl: string,
  scope: 'page' | 'site',
  now: () => number = Date.now,
): Promise<CrawlResult> {
  const start = clean(startUrl);
  const result: CrawlResult = { pages: [], skipped: [], gone: [], forbidden: [], failure: null };
  if (!start) return { ...result, failure: WHY['bad_address']! };
  const began = now();
  const headers = { 'user-agent': `${ROBOTS_AGENT}/1.0 (reads a company's own website for its phone assistant)`, accept: 'text/html,application/xhtml+xml' };

  /** One address, following redirects by hand: each hop is a new, fully checked request that must stay on the site. */
  async function get(first: URL, maxBytes: number, allowed: (u: URL) => boolean) {
    let url = first;
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      const r = await safeFetch({ url: url.href, headers, timeoutMs: PAGE_TIMEOUT_MS, maxBytes });
      if (!r.ok) return { fail: r.reason } as const;
      if ([301, 302, 303, 307, 308].includes(r.status) && r.location) {
        const next = clean(r.location, url.href);
        if (!next || next.host !== start!.host) return { fail: 'away' } as const;
        if (!allowed(next)) return { fail: 'robots' } as const;
        url = next;
        continue;
      }
      return { reply: r, url } as const;
    }
    return { fail: 'redirect' } as const;
  }

  // The site's rules first. Missing (4xx) means everything is allowed; unreachable or broken means we do not guess.
  let rules = '';
  const robots = await get(new URL('/robots.txt', start), ROBOTS_BYTES, () => true);
  if ('fail' in robots) {
    if (robots.fail === 'too_large') rules = '';
    else return { ...result, failure: WHY[robots.fail as string] ?? WHY['unreachable']! };
  } else if (robots.reply.status >= 500) {
    return { ...result, failure: 'The site could not be reached.' };
  } else if (robots.reply.status < 400) {
    rules = robots.reply.body.toString('utf8');
  }
  const mayRead = (u: URL) => robotsAllows(rules, u.pathname + u.search);

  const seen = new Set<string>([start.href]);
  let queue: { url: URL; depth: number }[] = [{ url: start, depth: 0 }];
  let attempted = 0;
  while (queue.length > 0) {
    const { url, depth } = queue.shift()!;
    if (attempted >= MAX_PAGES) {
      result.skipped.push({ url: url.href, reason: `Only the first ${MAX_PAGES} pages are read.` });
      continue;
    }
    if (now() - began > TOTAL_TIME_MS) {
      result.skipped.push({ url: url.href, reason: 'Ran out of time before this page.' });
      continue;
    }
    attempted++;
    if (!mayRead(url)) {
      result.skipped.push({ url: url.href, reason: ROBOTS_NO });
      result.forbidden.push(url.href);
      continue;
    }
    const got = await get(url, MAX_PAGE_BYTES, mayRead);
    if ('fail' in got) {
      if (got.fail === 'robots') result.forbidden.push(url.href);
      result.skipped.push({ url: url.href, reason: got.fail === 'robots' ? ROBOTS_NO : (WHY[got.fail as string] ?? WHY['unreachable']!) });
      continue;
    }
    const { reply } = got;
    if (reply.status === 404 || reply.status === 410) {
      result.gone.push(url.href);
      result.skipped.push({ url: url.href, reason: 'The page was not found.' });
      continue;
    }
    if (reply.status < 200 || reply.status >= 300) {
      result.skipped.push({ url: url.href, reason: `The site answered with status ${reply.status}.` });
      continue;
    }
    if (!/^(text\/html|application\/xhtml\+xml)/i.test(reply.contentType ?? '')) {
      result.skipped.push({ url: url.href, reason: 'This is not a web page.' });
      continue;
    }
    const page = parseHtml(reply.body.toString('utf8'));
    if (page.noindex || forbidsIndexing(reply.robotsTag ?? '')) {
      result.forbidden.push(url.href);
      result.skipped.push({ url: url.href, reason: 'The page asks not to be read (noindex).' });
      continue;
    }
    if (!page.text) {
      result.skipped.push({ url: url.href, reason: 'There is no readable text on this page.' });
      continue;
    }
    result.pages.push({ url: url.href, title: page.title, text: page.text });

    if (scope === 'site' && depth < MAX_DEPTH) {
      for (const link of page.links) {
        const next = clean(link, got.url.href);
        if (!next || next.host !== start.host || NOT_A_PAGE.test(next.pathname) || seen.has(next.href)) continue;
        seen.add(next.href);
        queue.push({ url: next, depth: depth + 1 });
      }
    }
  }
  queue = [];
  if (result.pages.length === 0 && result.gone.length === 0) {
    result.failure = result.skipped[0]?.reason ?? 'There is no readable text on this page.';
  }
  return result;
}

export interface WebsiteDeps {
  database: Database;
  storage: ObjectStorage;
  safeFetch: SafeFetch;
  /** Queues a document for indexing, or indexes it now when there is no worker. */
  index: (job: { organizationId: string; actorUserId: string; documentId: string; version: number }) => Promise<void>;
  audit: Pick<AuditService, 'record'>;
  logger: Logger;
}

export const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
const DAY_MS = 86_400_000;
export const nextRead = (refresh: string, from: Date): Date | null =>
  refresh === 'daily' ? new Date(from.getTime() + DAY_MS) : refresh === 'weekly' ? new Date(from.getTime() + 7 * DAY_MS) : null;

export function createWebsiteImporter(deps: WebsiteDeps) {
  const { database, storage, safeFetch, index, audit, logger } = deps;

  return async function importWebsite(job: WebsiteJob): Promise<void> {
    const ctx = { organizationId: job.organizationId, userId: job.actorUserId };

    // One read at a time per site: a second job (a double click, the daily timer) finds it busy and leaves.
    const site = await withTenantContext(database.db, ctx, async (tx) => {
      const rows = await tx.execute<{ start_url: string; scope: 'page' | 'site'; refresh: string; status: string; fresh: boolean }>(sql`
        select w.start_url, w.scope, w.refresh, w.status,
               (w.reading_since is not null and w.reading_since > now() - make_interval(mins => ${STALE_READING_MINUTES})) as fresh
        from knowledge_web_sites w join knowledge_sources s on s.id = w.source_id and s.organization_id = w.organization_id
        where w.source_id = ${job.sourceId} and w.organization_id = ${job.organizationId} and s.status <> 'archived'
        for update of w`);
      const row = rows[0];
      if (!row || (row.status === 'reading' && row.fresh)) return null;
      await tx.execute(sql`
        update knowledge_web_sites set status = 'reading', reading_since = now(), failure_reason = null, updated_at = now()
        where source_id = ${job.sourceId} and organization_id = ${job.organizationId}`);
      return row;
    });
    if (!site) return;

    try {
      const crawl = await crawlSite(safeFetch, site.start_url, site.scope);
      const counts = { added: 0, changed: 0, unchanged: 0, removed: 0 };
      const toIndex: { documentId: string; version: number }[] = [];

      for (const page of crawl.pages) {
        const bytes = Buffer.from(page.text, 'utf8');
        const checksum = createHash('sha256').update(bytes).digest('hex');
        const storageKey = `documents/${checksum}`;
        const name = (page.title || new URL(page.url).pathname || page.url).slice(0, 255);
        await storage.put({ organizationId: job.organizationId, key: storageKey, contentType: 'text/plain', body: bytes });
        const outcome = await withTenantContext(database.db, ctx, async (tx) => {
          const found = (
            await tx.execute<{ id: string; version: number; checksum: string }>(sql`
              select id, version, checksum from knowledge_documents
              where source_id = ${job.sourceId} and organization_id = ${job.organizationId} and status <> 'deleted' and metadata->>'url' = ${page.url}
              for update`)
          )[0];
          if (found?.checksum === checksum) return { kind: 'unchanged' as const };
          // Two pages with the same text are one document: the second is left out.
          const twin = await tx.execute(sql`
            select 1 from knowledge_documents where source_id = ${job.sourceId} and organization_id = ${job.organizationId}
              and checksum = ${checksum} and status <> 'deleted' ${found ? sql`and id <> ${found.id}` : sql``}`);
          if (twin.length > 0) return { kind: 'twin' as const };
          if (found) {
            const version = Number(found.version) + 1;
            await tx.execute(sql`
              update knowledge_documents set name = ${name}, content_type = 'text/plain', byte_size = ${bytes.length}, checksum = ${checksum},
                     storage_key = ${storageKey}, version = ${version}, status = 'pending', failure_reason = null, failure_category = null, updated_at = now()
              where id = ${found.id} and organization_id = ${job.organizationId}`);
            await tx.execute(sql`
              insert into knowledge_document_versions (organization_id, document_id, version, name, content_type, byte_size, checksum, storage_key, change, created_by_user_id)
              values (${job.organizationId}, ${found.id}, ${version}, ${name}, 'text/plain', ${bytes.length}, ${checksum}, ${storageKey}, 'refreshed', ${job.actorUserId})`);
            return { kind: 'changed' as const, documentId: found.id, version };
          }
          const created = (
            await tx.execute<{ id: string }>(sql`
              insert into knowledge_documents (organization_id, source_id, name, content_type, byte_size, checksum, storage_key, status, version, metadata, created_by_user_id)
              values (${job.organizationId}, ${job.sourceId}, ${name}, 'text/plain', ${bytes.length}, ${checksum}, ${storageKey}, 'pending', 1,
                      ${JSON.stringify({ url: page.url })}::jsonb, ${job.actorUserId})
              returning id`)
          )[0]!;
          await tx.execute(sql`
            insert into knowledge_document_versions (organization_id, document_id, version, name, content_type, byte_size, checksum, storage_key, change, created_by_user_id)
            values (${job.organizationId}, ${created.id}, 1, ${name}, 'text/plain', ${bytes.length}, ${checksum}, ${storageKey}, 'added', ${job.actorUserId})`);
          return { kind: 'added' as const, documentId: created.id, version: 1 };
        });
        if (outcome.kind === 'twin') crawl.skipped.push({ url: page.url, reason: 'The same text as another page, so it is kept once.' });
        else if (outcome.kind === 'unchanged') counts.unchanged++;
        else {
          counts[outcome.kind]++;
          toIndex.push({ documentId: outcome.documentId, version: outcome.version });
        }
      }

      // A page the site no longer has is removed with its text and chunks.
      const away = [...crawl.gone, ...crawl.forbidden];
      if (away.length > 0) {
        const keys = await withTenantContext(database.db, ctx, async (tx) => {
          const docs = await tx.execute<{ id: string }>(sql`
            select id from knowledge_documents
            where source_id = ${job.sourceId} and organization_id = ${job.organizationId} and status <> 'deleted'
              and metadata->>'url' = any(${`{${away.map((u) => `"${u.replace(/(["\\])/g, '\\$1')}"`).join(',')}}`}::text[])`);
          const ids = docs.map((d) => d.id);
          const storageKeys = await eraseDocumentData(tx, job.organizationId, ids);
          if (ids.length > 0) {
            await tx.execute(sql`
              update knowledge_documents set status = 'deleted', indexed_version = null, chunk_count = 0, storage_key = null, updated_at = now()
              where organization_id = ${job.organizationId} and id = any(${`{${ids.join(',')}}`}::uuid[])`);
          }
          counts.removed = ids.length;
          return storageKeys;
        });
        for (const key of keys) await storage.delete(job.organizationId, key).catch(() => undefined);
      }

      // Nothing read and nothing removed is not a site that is ready: say why (a refresh that removed pages is).
      const failure = crawl.failure ?? (crawl.pages.length === 0 && counts.removed === 0 ? (crawl.skipped[0]?.reason ?? null) : null);
      const finished = new Date();
      await withTenantContext(database.db, ctx, async (tx) => {
        await tx.execute(sql`
          update knowledge_web_sites set status = ${failure ? 'failed' : 'ready'}, failure_reason = ${failure},
                 pages_read = ${crawl.pages.length}, skipped = ${JSON.stringify(crawl.skipped.slice(0, MAX_LISTED))}::jsonb,
                 last_read_at = now(), next_read_at = ${nextRead(site.refresh, finished)?.toISOString() ?? null}::timestamptz,
                 reading_since = null, updated_at = now()
          where source_id = ${job.sourceId} and organization_id = ${job.organizationId}`);
      });
      for (const doc of toIndex) await index({ organizationId: job.organizationId, actorUserId: job.actorUserId, ...doc });
      await audit.record({
        organizationId: job.organizationId,
        actorUserId: job.actorUserId,
        eventType: 'knowledge.website.imported',
        resourceType: 'knowledge_source',
        resourceId: job.sourceId,
        metadata: { pages: crawl.pages.length, skipped: crawl.skipped.length, ...counts },
      });
      logger.info({ sourceId: job.sourceId, pages: crawl.pages.length, skipped: crawl.skipped.length }, 'knowledge.website.imported');
    } catch (err) {
      logger.error({ sourceId: job.sourceId, err: (err as Error).message }, 'knowledge.website.failed');
      await withTenantContext(database.db, ctx, (tx) =>
        tx.execute(sql`
          update knowledge_web_sites set status = 'failed', failure_reason = 'Something went wrong while reading this site. Try again.',
                 reading_since = null, updated_at = now()
          where source_id = ${job.sourceId} and organization_id = ${job.organizationId}`),
      ).catch(() => undefined);
    }
  };
}

/** The sites of one workspace whose daily or weekly read is due (and not being read right now). Runs in that workspace's context. */
export async function dueWebsites(tx: Tx, organizationId: string, at: Date): Promise<WebsiteJob[]> {
  const due = await tx.execute<{ source_id: string; created_by_user_id: string | null }>(sql`
    select w.source_id, w.created_by_user_id from knowledge_web_sites w
    join knowledge_sources s on s.id = w.source_id and s.organization_id = w.organization_id
    where w.organization_id = ${organizationId} and w.refresh <> 'manual' and s.status <> 'archived'
      and w.next_read_at is not null and w.next_read_at <= ${at.toISOString()}::timestamptz
      and (w.status <> 'reading' or w.reading_since < now() - make_interval(mins => ${STALE_READING_MINUTES}))`);
  return due.map((d) => ({ organizationId, actorUserId: d.created_by_user_id ?? SYSTEM_USER, sourceId: d.source_id }));
}
