import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { sql, withoutTenantContext } from '@platform/db';

import { migratorDatabase } from './fixtures.js';

const FILE = fileURLToPath(
  new URL('../../../../packages/db/drizzle/0041_candidate_sources.sql', import.meta.url),
);

/**
 * Re-runs the backfill part of migration 0041 (the FORCE RLS toggles and the relabelling
 * UPDATEs, in one transaction) as platform_migrator, the role that really runs migrations:
 * it is the table owner with no tenant context and no BYPASSRLS, so under FORCE RLS the
 * UPDATEs only work because the migration lifts FORCE first. A superuser would hide that.
 */
export async function runSourceBackfill(): Promise<void> {
  const statements = readFileSync(FILE, 'utf8')
    .split('--> statement-breakpoint')
    .map((part) => part.replace(/^\s*--.*$/gm, '').trim())
    .filter((part) => part.startsWith('UPDATE') || /ROW LEVEL SECURITY/.test(part));
  const count = (re: RegExp) => statements.filter((s) => re.test(s)).length;
  if (count(/^UPDATE/) !== 4 || count(/NO FORCE/) !== 4 || count(/" FORCE ROW/) !== 4) {
    throw new Error(`unexpected backfill shape: ${statements.length} statements`);
  }
  const db = migratorDatabase();
  try {
    await withoutTenantContext(db.db, async (tx) => {
      for (const statement of statements) await tx.execute(sql.raw(statement));
    });
  } finally {
    await db.close();
  }
}
