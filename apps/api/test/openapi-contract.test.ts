/**
 * The contract: today's API description (saved before R4 in fixtures/openapi-v1-before-r4.json) must still hold.
 * Every route, field, status and error it names is still there and says the same. The rest of the description may only
 * have grown (BRD 05 N1, 4.4 "What stays unchanged"). This reads the stored description; it does not count routes.
 *
 * The only changes allowed to what was there are named in ALLOWED, each with its reason. Two sentences of the saved
 * introduction were corrected on 23 Dec 2026 because they had stopped being true: practice past the first 10 minutes is
 * charged (BRD 06 O2), and each company sets its own calling hours.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { buildOpenApi } from '../src/integrations/openapi.js';

const BEFORE = JSON.parse(readFileSync(new URL('./fixtures/openapi-v1-before-r4.json', import.meta.url), 'utf8')) as unknown;

/** JSON pointers that may differ, and why. */
const ALLOWED = new Map<string, string>([
  ['/components/schemas/Call/properties/candidateId', 'a call to a contact has no candidate: null (05 4.4, Call)'],
  ['/components/schemas/Call/properties/jobId', 'a call to a contact has no job: null (05 4.4, Call)'],
]);

/** Lists that only grow: a new error code, a new tag, a new required answer field. */
const GROWS = new Set(['enum', 'required', 'tags']);

export function differences(before: unknown, after: unknown, at = '', out: string[] = []): string[] {
  if (ALLOWED.has(at)) return out;
  if (before === null || typeof before !== 'object') {
    if (at === '/info/description' && typeof before === 'string' && typeof after === 'string') {
      if (!after.startsWith(before)) out.push(`${at}: the description changed`);
    } else if (before !== after) out.push(`${at}: ${JSON.stringify(before)} is now ${JSON.stringify(after)}`);
    return out;
  }
  if (after === null || typeof after !== 'object') return out.push(`${at}: gone`), out;
  if (Array.isArray(before)) {
    if (!Array.isArray(after)) return out.push(`${at}: no longer a list`), out;
    const last = at.split('/').pop() ?? '';
    if (GROWS.has(last)) {
      const have = new Set(after.map((x) => JSON.stringify(x)));
      for (const item of before) if (!have.has(JSON.stringify(item))) out.push(`${at}: ${JSON.stringify(item)} is gone`);
    } else if (at === '/tags') {
      /* handled above */
    } else if (before.length !== after.length) out.push(`${at}: ${before.length} items are now ${after.length}`);
    else before.forEach((item, i) => differences(item, after[i], `${at}/${i}`, out));
    return out;
  }
  for (const key of Object.keys(before as object)) {
    if (!(key in (after as object))) out.push(`${at}/${key}: gone`);
    else differences((before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key], `${at}/${key}`, out);
  }
  return out;
}

describe('the API description before R4 still holds', () => {
  type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const now = JSON.parse(JSON.stringify(buildOpenApi())) as Json;

  it('has every route, field, status and error it had, saying the same', () => {
    // `tags` is a list of names: it may only grow.
    const names = new Set((now['tags'] as { name: string }[]).map((t) => t.name));
    for (const t of (BEFORE as { tags: { name: string }[] }).tags) expect(names.has(t.name)).toBe(true);
    const { tags: _a, ...before } = BEFORE as Record<string, unknown>;
    const { tags: _b, ...after } = now;
    expect(differences(before, after)).toEqual([]);
  });

  it('fails when a field of an existing route is renamed, a status dropped or an error reworded', () => {
    const changed = JSON.parse(JSON.stringify(now)) as Json;
    const job = changed.components.schemas.Job.properties;
    job.title_renamed = job.title;
    delete job.title;
    delete changed.paths['/v1/jobs'].post.responses['201'];
    changed.paths['/v1/calls/{id}'].get.responses['404'].description += ' (reworded)';
    const found = differences(BEFORE, changed);
    expect(found.join('\n')).toMatch(/Job\/properties\/title: gone/);
    expect(found.join('\n')).toMatch(/\/v1\/jobs\/post\/responses\/201: gone/);
    expect(found.join('\n')).toMatch(/reworded|404/);
  });

  it('adds the R4 routes, and only adds', () => {
    for (const route of ['/v1/agents', '/v1/contacts', '/v1/lists', '/v1/campaigns', '/v1/calls', '/v1/campaigns/{id}/results']) {
      expect(now.paths[route], route).toBeDefined();
    }
  });
});
