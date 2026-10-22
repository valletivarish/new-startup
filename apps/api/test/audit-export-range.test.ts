/** The activity log's CSV downloads cover only the dates the person chose. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { superDatabase } from './setup/fixtures.js';
import { createOrganization, inviteAndCaptureToken, registerUser, startApi, type ApiHarness } from './setup/api-harness.js';

let api: ApiHarness;

beforeAll(async () => {
  api = await startApi();
}, 120_000);

afterAll(async () => {
  await api?.close();
});

const countOf = (csv: string) => Number(/# export_meta count=(\d+)/.exec(csv)?.[1] ?? -1);

describe('POST /audit/export.csv', () => {
  it('applies from and to to the full log and to stage moves', async () => {
    const owner = await registerUser(api, 'export-owner');
    const orgId = await createOrganization(api, owner, 'Export Freight');
    await inviteAndCaptureToken(api, owner, `old-${Date.now()}@example.test`, 'viewer');
    await inviteAndCaptureToken(api, owner, `new-${Date.now()}@example.test`, 'viewer');

    // Push the older invite's audit row into January.
    const su = superDatabase();
    try {
      await su.db.execute(sql`
        update audit_events set created_at = '2026-01-05T10:00:00Z'
        where id = (
          select id from audit_events
          where organization_id = ${orgId} and event_type = 'invitation.created'
          order by created_at asc limit 1
        )
      `);
    } finally {
      await su.close();
    }

    const csv = async (payload: Record<string, unknown>) => {
      const res = await api.request({ method: 'POST', url: '/audit/export.csv', cookie: owner.cookie, payload });
      expect(res.statusCode).toBe(201);
      return res.body;
    };
    const created = (body: string) => body.split('\n').filter((l) => /^20\d\d-/.test(l) && /invit/i.test(l)).length;

    const everything = await csv({ kind: 'all' });
    const january = await csv({ kind: 'all', from: '2026-01-01', to: '2026-01-31' });
    expect(created(everything)).toBe(2);
    expect(created(january)).toBe(1);
    expect(countOf(january)).toBeLessThan(countOf(everything));

    // A range with nothing in it downloads a header and no rows.
    const empty = await csv({ kind: 'all', from: '2025-01-01', to: '2025-01-31' });
    expect(countOf(empty)).toBe(0);

    // Stage moves use the same dates (none exist here, so both are empty, and the range is still validated).
    expect(countOf(await csv({ kind: 'stage', from: '2026-01-01', to: '2026-01-31' }))).toBe(0);
    const bad = await api.request({
      method: 'POST',
      url: '/audit/export.csv',
      cookie: owner.cookie,
      payload: { kind: 'stage', from: '2026-02-01', to: '2026-01-01' },
    });
    expect(bad.statusCode).toBe(422);
  });
});
