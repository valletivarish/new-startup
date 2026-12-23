/**
 * Secrets a person saves for actions (BRD 05 4.3). Write-only: a value goes in sealed and no route, log or activity
 * entry ever returns it. Replacing is the only change; the old value is gone at once.
 *
 * `openSecret` is for the one function that sends an action's request (actions/run-action.ts, the Test button).
 */

import { sql, withTenantContext, type Database } from '@platform/db';
import { z } from 'zod';

import type { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../errors.js';
import { open, seal, secretsReady, SecretsNotSetUp } from './secret-box.js';

export const SECRET_KINDS = ['bearer', 'header', 'basic'] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

// Plain printable characters only: a line break in a header value would let a secret add headers of its own.
const PLAIN = /^[\x20-\x7e]+$/;
const Value = z.string().min(4, 'Enter at least 4 characters.').max(2000, 'A secret can be up to 2,000 characters.').regex(PLAIN, 'Use plain characters only.');

const Username = z.string().min(1).max(200).regex(PLAIN).refine((u) => !u.includes(':'), 'A user name cannot have a colon.');

export const SecretCreate = z.object({
  name: z.string().trim().min(1, 'Give the secret a name.').max(60, 'The name can be up to 60 characters.'),
  kind: z.enum(SECRET_KINDS),
  /** The token, the header value, or for basic the password. */
  value: Value,
  /** Basic only. */
  username: Username.optional(),
}).strict().refine((b) => (b.kind === 'basic') === (b.username !== undefined), {
  message: 'A user name goes with a basic secret, and only with that.',
  path: ['username'],
});
export const SecretReplace = z.object({ value: Value, username: Username.optional() }).strict();

export interface SecretActor {
  organizationId: string;
  userId: string;
}

export interface SecretView {
  id: string;
  name: string;
  kind: SecretKind;
  createdAt: string;
  /** "Last changed". */
  updatedAt: string;
  usedBy: { id: string; name: string }[];
}

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

/** What is opened for one request. */
export interface OpenedSecret {
  kind: SecretKind;
  value: string;
  username?: string;
}

/** The value, for sending; null when it is gone or cannot be opened (a key that was removed). */
export async function openSecret(tx: Tx, organizationId: string, id: string): Promise<OpenedSecret | null> {
  const rows = await tx.execute<{ kind: SecretKind; sealed: string }>(sql`
    select kind, sealed from workspace_secrets where id = ${id} and organization_id = ${organizationId}`);
  const row = rows[0];
  if (!row) return null;
  try {
    const parsed = JSON.parse(open(row.sealed)) as { value?: string; username?: string };
    return typeof parsed.value === 'string' ? { kind: row.kind, value: parsed.value, ...(parsed.username ? { username: parsed.username } : {}) } : null;
  } catch {
    return null;
  }
}

const NOT_SET_UP = () => new ApiError('not_available', 'Secrets are not set up on this server yet.');

export function createSecretsService(database: Database, audit: AuditService) {
  const tenant = <T>(a: SecretActor, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(database.db, { organizationId: a.organizationId, userId: a.userId }, fn);
  const log = (a: SecretActor, eventType: string, id: string, name: string) =>
    audit.record({ organizationId: a.organizationId, actorUserId: a.userId, eventType, resourceType: 'secret', resourceId: id, metadata: { name } });
  /** The value and, for basic, the user name, sealed together. */
  const sealed = (v: { value: string; username?: string | undefined }) => {
    if (!secretsReady()) throw NOT_SET_UP();
    try {
      return seal(JSON.stringify({ value: v.value, ...(v.username ? { username: v.username } : {}) }));
    } catch (e) {
      throw e instanceof SecretsNotSetUp ? NOT_SET_UP() : e;
    }
  };

  async function viewOf(tx: Tx, a: SecretActor, id?: string): Promise<SecretView[]> {
    const rows = await tx.execute<{ id: string; name: string; kind: SecretKind; created_at: string; updated_at: string; used: { id: string; name: string }[] }>(sql`
      select s.id, s.name, s.kind, s.created_at::text, s.updated_at::text,
             coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name) order by w.name)
                       from web_actions w where w.organization_id = s.organization_id and w.secret_id = s.id), '[]'::jsonb) as used
      from workspace_secrets s
      where s.organization_id = ${a.organizationId} ${id ? sql`and s.id = ${id}` : sql``}
      order by lower(s.name)`);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
      usedBy: r.used,
    }));
  }

  return {
    list: (a: SecretActor) => tenant(a, (tx) => viewOf(tx, a)),

    async create(a: SecretActor, input: z.infer<typeof SecretCreate>): Promise<SecretView> {
      const box = sealed(input);
      const made = await tenant(a, async (tx) => {
        try {
          const rows = await tx.execute<{ id: string }>(sql`
            insert into workspace_secrets (organization_id, name, kind, sealed, created_by_user_id, updated_by_user_id)
            values (${a.organizationId}, ${input.name}, ${input.kind}, ${box}, ${a.userId}, ${a.userId})
            returning id`);
          const id = rows[0]!.id;
          return (await viewOf(tx, a, id))[0]!;
        } catch (e) {
          if ((e as { cause?: { code?: string } }).cause?.code === '23505') throw ApiError.conflict('A secret with that name already exists.');
          throw e;
        }
      });
      await log(a, 'integrations.secret_created', made.id, made.name);
      return made;
    },

    async replace(a: SecretActor, id: string, input: z.infer<typeof SecretReplace>): Promise<SecretView> {
      const made = await tenant(a, async (tx) => {
        const cur = (await tx.execute<{ kind: SecretKind }>(sql`
          select kind from workspace_secrets where id = ${id} and organization_id = ${a.organizationId} for update`))[0];
        if (!cur) throw ApiError.notFound('Secret');
        if ((cur.kind === 'basic') !== (input.username !== undefined)) {
          throw ApiError.validation([{ field: 'username', message: 'A user name goes with a basic secret, and only with that.' }]);
        }
        const box = sealed(input);
        await tx.execute(sql`
          update workspace_secrets set sealed = ${box}, updated_by_user_id = ${a.userId}, updated_at = now()
          where id = ${id} and organization_id = ${a.organizationId}`);
        return (await viewOf(tx, a, id))[0]!;
      });
      await log(a, 'integrations.secret_replaced', made.id, made.name);
      return made;
    },

    /** Refused with the list of actions that use it. */
    async remove(a: SecretActor, id: string): Promise<void> {
      const gone = await tenant(a, async (tx) => {
        const cur = (await viewOf(tx, a, id))[0];
        if (!cur) throw ApiError.notFound('Secret');
        if (cur.usedBy.length > 0) {
          throw new ApiError('conflict', `Remove it from ${cur.usedBy.map((u) => u.name).join(', ')} first.`, undefined, { actions: cur.usedBy });
        }
        await tx.execute(sql`delete from workspace_secrets where id = ${id} and organization_id = ${a.organizationId}`);
        return cur;
      });
      await log(a, 'integrations.secret_deleted', gone.id, gone.name);
    },
  };
}

export type SecretsService = ReturnType<typeof createSecretsService>;
