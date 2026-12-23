#!/usr/bin/env node
/**
 * Links candidates saved before migration 0055 to a contact. Dry run unless --apply.
 * Re-runnable. Needs DATABASE_URL.
 *
 *   node scripts/backfill-contacts.mjs          # counts what it would do
 *   node scripts/backfill-contacts.mjs --apply  # does it
 */

import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(repoRoot, 'packages/db/src/scripts/backfill-contacts.ts');
const result = spawnSync('pnpm', ['--filter', '@platform/db', 'exec', 'tsx', entry, ...process.argv.slice(2)], {
  cwd: repoRoot,
  stdio: 'inherit',
  env: process.env,
});
process.exit(result.status ?? 1);
