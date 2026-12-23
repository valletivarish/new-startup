/**
 * Gives every candidate with a valid number a contact (ADR-011). New rows are linked by the database
 * (migration 0055); this catches rows saved before it. Safe to run again: it only touches candidates
 * with no contact yet.
 *
 * Dry run unless --apply is given. Needs DATABASE_URL (platform_app): row-level security is on, so each
 * company is read and written under its own context.
 */

import { sql } from 'drizzle-orm';

import { createDatabase } from '../client.js';
import { withTenantContext } from '../tenant-context.js';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
const BATCH = 5000;
const apply = process.argv.includes('--apply');

const url = process.env['DATABASE_URL'];
if (!url) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env, or export it.');
  process.exit(1);
}

const database = createDatabase({ url, maxConnections: 1 });
try {
  // organizations is not under row-level security, so the list of companies needs no context.
  const orgs = await database.db.transaction((tx) => tx.execute<{ id: string }>(sql`select id from organizations`));
  let todo = 0;
  let done = 0;
  for (const org of orgs) {
    for (;;) {
      const ids = await withTenantContext(database.db, { organizationId: org.id, userId: SYSTEM_USER }, async (tx) => {
        const rows = await tx.execute<{ id: string }>(sql`
          select id from candidates
          where organization_id = ${org.id} and contact_id is null and phone is not null
            and normalize_phone_e164(phone) is not null
          order by id limit ${BATCH}`);
        if (!apply) {
          const [n] = await tx.execute<{ n: number }>(sql`
            select count(*)::int as n from candidates
            where organization_id = ${org.id} and contact_id is null and phone is not null
              and normalize_phone_e164(phone) is not null`);
          todo += n?.n ?? 0;
          return [];
        }
        if (rows.length > 0) await tx.execute(sql`select link_candidate_contacts(${sql`array[${sql.join(rows.map((r) => sql`${r.id}::uuid`), sql`, `)}]`})`);
        return rows;
      });
      done += ids.length;
      // A dry run counts each company once; a real run goes on until nothing is left.
      if (ids.length < BATCH) break;
    }
  }
  console.log(
    apply
      ? `backfill-contacts: linked ${done} candidates to contacts.`
      : `backfill-contacts: dry run. ${todo} candidates have a valid number and no contact. Run again with --apply to link them.`,
  );
} catch (error) {
  console.error('backfill-contacts failed:', error);
  process.exitCode = 1;
} finally {
  await database.close();
}
