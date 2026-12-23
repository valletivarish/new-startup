/**
 * Every documented sample of the R4 routes is sent with a practice key and must answer in the documented shape (05 N3),
 * and the quickstart, copied as it stands, places a call on the fake line (05 N4). A route without a sample, or a sample
 * whose answer no longer matches, fails here.
 */
import 'reflect-metadata';
import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildOpenApi } from '../src/integrations/openapi.js';
import { quickstartScript, SAMPLES } from '../src/integrations/api-samples.js';
import { createOrganization, registerUser, startApi, type ApiHarness } from './setup/api-harness.js';

let api: ApiHarness;
let key: string;
let base: string;

beforeAll(async () => {
  api = await startApi();
  const owner = await registerUser(api, 'samples');
  await createOrganization(api, owner, 'City Foods');
  const res = await api.request({
    method: 'POST', url: '/organization/api-keys', cookie: owner.cookie,
    payload: { name: 'Samples', mode: 'test', scopes: ['agents', 'contacts', 'campaigns', 'calls', 'results'] },
  });
  key = (JSON.parse(res.body) as { key: string }).key;
  await api.built.app.getHttpAdapter().getInstance().listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(api.built.app.getHttpAdapter().getInstance().server.address() as AddressInfo).port}`;
}, 120_000);
afterAll(async () => api?.close());

/** Free-form objects: their keys are the caller's, so only that they are an object is compared. */
const FREE = new Set(['fields', 'metadata', 'variables', 'results']);

export function shapeProblems(documented: unknown, actual: unknown, at = '$'): string[] {
  if (documented === null || actual === null) return documented === actual ? [] : [`${at}: documented ${JSON.stringify(documented)?.slice(0, 30)}, got ${JSON.stringify(actual)?.slice(0, 30)}`];
  if (Array.isArray(documented)) {
    if (!Array.isArray(actual)) return [`${at}: not a list`];
    if (documented.length > 0 && actual.length === 0) return [`${at}: documented a row, got an empty list`];
    return documented.length > 0 ? shapeProblems(documented[0], actual[0], `${at}[0]`) : [];
  }
  if (typeof documented === 'object') {
    if (typeof actual !== 'object' || Array.isArray(actual)) return [`${at}: not an object`];
    if (FREE.has(at.split('.').pop() ?? '')) return [];
    const d = documented as Record<string, unknown>;
    const a = actual as Record<string, unknown>;
    const problems = [
      ...Object.keys(d).filter((k) => !(k in a)).map((k) => `${at}.${k}: documented but not answered`),
      ...Object.keys(a).filter((k) => !(k in d)).map((k) => `${at}.${k}: answered but not documented`),
    ];
    for (const k of Object.keys(d)) if (k in a) problems.push(...shapeProblems(d[k], a[k], `${at}.${k}`));
    return problems;
  }
  return typeof documented === typeof actual ? [] : [`${at}: documented a ${typeof documented}, got a ${typeof actual}`];
}

describe('the documented samples', () => {
  it('every R4 route in the API description has a sample, and every sample belongs to a route', () => {
    const doc = buildOpenApi() as { paths: Record<string, Record<string, { tags: string[] }>> };
    const documented = new Set(SAMPLES.map((s) => `${s.method} ${s.route}`));
    const missing: string[] = [];
    for (const [route, ops] of Object.entries(doc.paths)) {
      for (const [method, op] of Object.entries(ops)) {
        const fresh = ['Assistants', 'Contacts', 'Lists', 'Campaigns'].includes(op.tags[0]!) || (route === '/v1/calls');
        const webhookNew = route === '/v1/webhook-endpoints/{id}' && method === 'patch';
        if (fresh && !webhookNew && !documented.has(`${method.toUpperCase()} ${route}`)) missing.push(`${method.toUpperCase()} ${route}`);
      }
    }
    expect(missing).toEqual([]);
    const strays = SAMPLES.filter((s) => !(doc.paths[s.route] as Record<string, unknown> | undefined)?.[s.method.toLowerCase()]);
    expect(strays.map((s) => s.id)).toEqual([]);
  });

  it('answers each sample, sent in order with a practice key, in the documented shape', async () => {
    const saved: Record<string, string> = {
      from: encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString()),
      to: encodeURIComponent(new Date(Date.now() + 3_600_000).toISOString()),
    };
    const fill = (text: string) => text.replace(/\{(\w+)\}/g, (_, name: string) => saved[name] ?? `{${name}}`);
    const problems: string[] = [];
    for (const sample of SAMPLES) {
      const body = sample.body === undefined ? undefined : (JSON.parse(fill(JSON.stringify(sample.body))) as object);
      const res = await api.request({
        method: sample.method, url: fill(sample.path), headers: { authorization: `Bearer ${key}` },
        ...(body !== undefined ? { payload: body } : {}),
      });
      if (res.statusCode !== sample.status) {
        problems.push(`${sample.id}: documented ${sample.status}, got ${res.statusCode} ${res.body.slice(0, 200)}`);
        continue;
      }
      if (sample.response === null) continue;
      const actual = JSON.parse(res.body) as unknown;
      problems.push(...shapeProblems(sample.response, actual).map((p) => `${sample.id} ${p}`));
      for (const [name, path] of Object.entries(sample.save ?? {})) {
        saved[name] = path.split('.').reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], actual) as string;
      }
    }
    expect(problems).toEqual([]);
  });

  it('notices a changed field: a documented key the API no longer answers is reported', () => {
    expect(shapeProblems({ id: 'a', name: 'x' }, { id: 'a', title: 'x' })).toEqual([
      '$.name: documented but not answered',
      '$.title: answered but not documented',
    ]);
  });
});

describe('the quickstart', () => {
  it('copied as it stands, places a call on the fake line', async () => {
    // A clean workspace, as a new reader has. Only the key placeholder is filled in; the address is the API on this machine.
    const reader = await registerUser(api, 'quickstart');
    await createOrganization(api, reader, 'City Foods quickstart');
    const made = await api.request({
      method: 'POST', url: '/organization/api-keys', cookie: reader.cookie,
      payload: { name: 'Quickstart', mode: 'test', scopes: ['agents', 'contacts', 'calls'] },
    });
    // The script the developer page shows is the one in the API description.
    const shown = (buildOpenApi() as { info: Record<string, string> }).info['x-quickstart']!;
    expect(shown).toBe(quickstartScript('{API}'));
    const script = shown.replace('{API}', 'https://example.test/backend').replace('nx_test_...', (JSON.parse(made.body) as { key: string }).key);
    // The server runs in this process, so the script must not block it: spawn, not spawnSync.
    const run = await new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn('bash', ['-c', `set -e\n${script}`], { env: { ...process.env, HRVOICE_API: base } });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      child.on('close', (status) => resolve({ status, stdout, stderr }));
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toMatch(/Call [0-9a-f-]{36}/);
    const call = JSON.parse(run.stdout.split('\n').slice(1).join('\n')) as { status: string; agentId: string; direction: string };
    expect(call).toMatchObject({ status: 'queued', direction: 'outbound' });
    expect(call.agentId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
