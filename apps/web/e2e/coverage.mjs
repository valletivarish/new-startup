#!/usr/bin/env node
/**
 * Checks API-COVERAGE.md against the API calls the last run really made (e2e/.state/hits.jsonl, written
 * by the network watcher in helpers.ts). Prints how many inventory routes the browser exercised, which
 * it did not (with the reason the table gives), and any call the browser made that the inventory does
 * not list (a sign the inventory has drifted). `--strict` exits 1 when a route the table says a test
 * covers was not hit, or a call is missing from the inventory.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = import.meta.dirname;
const hitsFile = join(dir, '.state/hits.jsonl');
if (!existsSync(hitsFile)) {
  console.log('coverage: no hits recorded (run the suite first)');
  process.exit(0);
}

const hits = readFileSync(hitsFile, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l));

// | METHOD | /route/:param | UI flow | test (or "- reason") |
const rows = readFileSync(join(dir, 'API-COVERAGE.md'), 'utf8')
  .split('\n')
  .map((l) => l.match(/^\|\s*(GET|POST|PUT|PATCH|DELETE)\s*\|\s*(\/\S+)\s*\|(.*)\|\s*$/))
  .filter(Boolean)
  .map((m) => {
    // Covered rows have a flow and a test cell; a row that is not covered has one cell: "- reason".
    const cells = m[3].split('|').map((c) => c.trim());
    return { m, cells };
  })
  .map(({ m, cells }) => ({
    method: m[1],
    route: m[2],
    flow: cells.length > 1 ? cells[0] : '',
    test: cells[cells.length - 1],
    re: new RegExp('^' + m[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]+/g, '[^/]+') + '$'),
  }));

const norm = (h) => ({ method: h.method === 'HEAD' ? 'GET' : h.method, path: h.path.split('?')[0] });
const seen = new Map();
const unlisted = new Set();
for (const h of hits) {
  const { method, path } = norm(h);
  const row = rows.find((r) => r.method === method && r.re.test(path));
  if (!row) {
    unlisted.add(`${method} ${path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')}`);
    continue;
  }
  seen.set(row, (seen.get(row) ?? 0) + 1);
}

const claimed = rows.filter((r) => !r.test.startsWith('-'));
const missed = claimed.filter((r) => !seen.has(r));
const uncovered = rows.filter((r) => r.test.startsWith('-'));
const touchedAnyway = uncovered.filter((r) => seen.has(r));

console.log(`\nAPI coverage: ${[...seen.keys()].length} of ${rows.length} inventory routes hit by the browser run`);
console.log(`  ${claimed.length - missed.length} of ${claimed.length} routes the table says a test covers were hit`);
for (const r of missed) console.log(`  CLAIMED BUT NOT HIT  ${r.method} ${r.route}   (${r.test})`);
console.log(`  ${uncovered.length} routes listed as not covered:`);
for (const r of uncovered) console.log(`    ${r.method} ${r.route}  ${r.test}${seen.has(r) ? '   <- but it WAS hit: update the table' : ''}`);
for (const u of unlisted) console.log(`  NOT IN INVENTORY  ${u}`);

if (process.argv.includes('--strict') && (missed.length || unlisted.size || touchedAnyway.length)) process.exit(1);
