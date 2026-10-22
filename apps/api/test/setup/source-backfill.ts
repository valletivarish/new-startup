import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { sql, withoutTenantContext } from '@platform/db';

import { superDatabase } from './fixtures.js';

const FILE = fileURLToPath(
  new URL('../../../../packages/db/drizzle/0041_candidate_sources.sql', import.meta.url),
);

/** Re-runs the relabelling UPDATEs of migration 0041 (they are idempotent) against fixture rows. */
export async function runSourceBackfill(): Promise<void> {
  const updates = readFileSync(FILE, 'utf8')
    .split('--> statement-breakpoint')
    .map((part) => part.replace(/^\s*--.*$/gm, '').trim())
    .filter((part) => part.startsWith('UPDATE'));
  if (updates.length !== 4) throw new Error(`expected 4 backfill updates, found ${updates.length}`);
  const db = superDatabase();
  try {
    await withoutTenantContext(db.db, async (tx) => {
      for (const statement of updates) await tx.execute(sql.raw(statement));
    });
  } finally {
    await db.close();
  }
}
