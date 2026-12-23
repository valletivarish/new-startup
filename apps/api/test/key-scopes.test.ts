/**
 * Key scopes (05 N14): the three new scopes grant only what 4.4 lists; an old key's scopes grant what they always did;
 * and the roles hold the new permission names beside the old ones, so nobody gains or loses access.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withoutTenantContext } from '@platform/db';

import { API_SCOPES, scopePermissions } from '../src/integrations/scopes.js';
import { superDatabase } from './setup/fixtures.js';

const sup = superDatabase();
afterAll(() => sup.close());
beforeAll(() => undefined);

async function held(role: string): Promise<Set<string>> {
  const rows = await withoutTenantContext(sup.db, (tx) => tx.execute<{ key: string }>(sql`
    select distinct p.key from roles r join role_permissions rp on rp.role_id = r.id join permissions p on p.id = rp.permission_id
    where r.key = ${role}`));
  return new Set(rows.map((r) => r.key));
}

describe('scopes', () => {
  it('has the three new scopes beside the old ones, and an old key gets exactly what it got', () => {
    expect(API_SCOPES).toEqual(expect.arrayContaining(['jobs', 'candidates', 'calls', 'results', 'webhooks', 'usage', 'support', 'agents', 'contacts', 'campaigns']));
    const old = scopePermissions(['jobs', 'calls']);
    expect([...old].sort()).toEqual(['calls.initiate', 'calls.read', 'jobs.create', 'jobs.read', 'jobs.update']);
    expect(old.has('agents.read' as never)).toBe(false);
  });

  it('contacts grants people and their numbers, agents the assistants, campaigns the campaigns', () => {
    expect([...scopePermissions(['contacts'])].sort()).toEqual(
      ['candidates.read_pii', 'contacts.create', 'contacts.delete', 'contacts.read', 'contacts.update'],
    );
    expect([...scopePermissions(['agents'])].sort()).toEqual(['agents.create', 'agents.deploy', 'agents.read', 'agents.test', 'agents.update']);
    expect([...scopePermissions(['campaigns'])].sort()).toEqual(['campaigns.create', 'campaigns.read', 'campaigns.run', 'campaigns.update']);
    expect(scopePermissions(['contacts']).has('calls.initiate' as never)).toBe(false);
  });
});

describe('roles hold the old and the new names', () => {
  it('Owner, Administrator and Recruiter hold both; an Analyst reads contacts and cannot create them', async () => {
    for (const role of ['owner', 'administrator', 'recruiter']) {
      const p = await held(role);
      for (const [old, now] of [['candidates.read', 'contacts.read'], ['candidates.create', 'contacts.create'], ['candidates.update', 'contacts.update'], ['jobs.read', 'campaigns.read'], ['jobs.create', 'campaigns.create']]) {
        expect(p.has(old!), `${role} ${old}`).toBe(true);
        expect(p.has(now!), `${role} ${now}`).toBe(true);
      }
    }
    const analyst = await held('analyst');
    expect(analyst.has('contacts.read')).toBe(true);
    expect(analyst.has('contacts.create')).toBe(false);
    expect(analyst.has('candidates.create')).toBe(false);
  });
});
