/**
 * Publishing an assistant keeps the settings of each action it lists, as they are then (BRD 05 4.2 "Who"):
 * `configuration.actions` holds the ids a person chose; `configuration.actionSettings` holds the copies,
 * written here and nowhere else. A call is compiled from the copies, so editing an action later changes
 * the next version, not the one already live. A secret's value is never in a copy: only the id of the secret.
 */

import { sql, type withTenantContext } from '@platform/db';

import { ACTION_COLUMNS, settingsOf, type ActionRow } from './rows.js';
import type { PinnedAction } from './schema.js';

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

const idsOf = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []);

/** The workspace's actions with these ids, as pinned copies. An id that is not found is left out. */
export async function loadPinned(tx: Tx, organizationId: string, ids: readonly string[]): Promise<PinnedAction[]> {
  if (ids.length === 0) return [];
  const rows = await tx.execute<ActionRow>(sql`
    select ${ACTION_COLUMNS} from web_actions
    where organization_id = ${organizationId} and id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
  const by = new Map(rows.map((r) => [r.id, { id: r.id, ...settingsOf(r) }]));
  return ids.flatMap((i) => by.get(i) ?? []);
}

/** For the publish check: which of these ids still exist. */
export async function existingActions(tx: Tx, organizationId: string, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.execute<{ id: string; name: string }>(sql`
    select id, name from web_actions
    where organization_id = ${organizationId} and id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Writes the copies into the version that is about to go live. Nothing to do for an assistant that uses no action. */
export async function pinActions(tx: Tx, organizationId: string, versionId: string): Promise<void> {
  const cur = await tx.execute<{ configuration: { actions?: unknown; actionSettings?: unknown } | null }>(sql`
    select configuration from agent_versions where id = ${versionId} and organization_id = ${organizationId}`);
  const c = cur[0]?.configuration ?? {};
  const ids = idsOf(c.actions);
  const had = Array.isArray(c.actionSettings) && c.actionSettings.length > 0;
  if (ids.length === 0 && !had) return;
  const pinned = await loadPinned(tx, organizationId, ids);
  await tx.execute(sql`
    update agent_versions
    set configuration = jsonb_set(configuration, '{actionSettings}', ${JSON.stringify(pinned)}::jsonb, true)
    where id = ${versionId} and organization_id = ${organizationId}`);
}
