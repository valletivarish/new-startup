/**
 * Web actions a workspace has saved (BRD 05 4.2): list, create, read, change, delete and Test.
 * What runs on a call is not here: see run-action.ts. Test uses the same request code as a call.
 */

import { randomUUID } from "node:crypto";

import { sql, withTenantContext, type Database } from "@platform/db";

import type { AuditService } from "../audit/audit.service.js";
import { ApiError, type FieldError } from "../errors.js";
import {
  createSafeFetch,
  type SafeFetchRequest,
  type SafeFetchResult,
} from "../net/safe-fetch.js";
import { secretsReady } from "../secrets/secret-box.js";
import { openSecret } from "../secrets/secrets.service.js";
import {
  checkInputs,
  execute,
  idempotencyKey,
  prepare,
  REASONS,
  shown,
  scrub,
} from "./request.js";
import { ACTION_COLUMNS, settingsOf, type ActionRow } from "./rows.js";
import {
  problemsWith,
  withDefaults,
  type ActionInput,
  type ActionSettings,
} from "./schema.js";

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

export interface ActionActor {
  organizationId: string;
  userId: string;
}

export interface ActionView extends ActionSettings {
  id: string;
  secretName: string | null;
  /** Assistants (a draft or the live version) that list it. */
  usedBy: { id: string; name: string }[];
  lastRun: { status: string; at: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface TestResult {
  ok: boolean;
  /** What was sent, secrets hidden. Null when nothing could be built. */
  sent: {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: string | null;
  } | null;
  status: number | null;
  /** What came back, cut to 2,000 characters, secrets hidden. */
  reply: string;
  /** The part of the reply the assistant would be given. */
  assistantSees: string;
  ms: number;
  /** One plain sentence when it did not work. */
  reason: string | null;
}

export type TestOutcome =
  TestResult | { needsConfirmation: true; warning: string };

const hostOf = (url: string) => {
  try {
    return new URL(url.replace(/\{[A-Za-z0-9_]+\}/g, "x")).host;
  } catch {
    return "";
  }
};

const sendingNow = new Set<string>();

export function createActionsService(deps: {
  database: Database;
  audit: AuditService;
  allowPrivate: boolean;
  safeFetch?: (r: SafeFetchRequest) => Promise<SafeFetchResult>;
}) {
  const { database, audit } = deps;
  const send =
    deps.safeFetch ?? createSafeFetch({ allowPrivate: deps.allowPrivate });
  const tenant = <T>(a: ActionActor, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(
      database.db,
      { organizationId: a.organizationId, userId: a.userId },
      fn,
    );
  const log = (
    a: ActionActor,
    eventType: string,
    id: string,
    s: Pick<ActionSettings, "name" | "method" | "url">,
  ) =>
    // The host only: never the path, the query or an input.
    audit.record({
      organizationId: a.organizationId,
      actorUserId: a.userId,
      eventType,
      resourceType: "action",
      resourceId: id,
      metadata: { name: s.name, method: s.method, host: hostOf(s.url) },
    });

  async function views(
    tx: Tx,
    a: ActionActor,
    id?: string,
  ): Promise<ActionView[]> {
    const rows = await tx.execute<
      ActionRow & {
        secret_name: string | null;
        used_by: { id: string; name: string }[];
        last_run: { status: string; at: string } | null;
      }
    >(sql`
      select w.id, w.name, w.description, w.kind, w.method, w.url, w.inputs, w.access_type, w.access_header, w.secret_id, w.headers,
        w.timeout_seconds, w.tries, w.retry_writes, w.keep_fields, w.failure_line, w.confirm_first, w.created_at::text, w.updated_at::text, s.name as secret_name,
        coalesce((select jsonb_agg(distinct jsonb_build_object('id', g.id, 'name', g.name))
                  from agent_versions v join agents g on g.id = v.agent_id
                  where v.organization_id = w.organization_id and v.status in ('draft', 'published')
                    and v.configuration->'actions' @> to_jsonb(w.id::text)), '[]'::jsonb) as used_by,
        (select jsonb_build_object('status', r.status, 'at', r.started_at)
         from action_runs r where r.action_id = w.id and r.status not in ('asked', 'running')
         order by r.started_at desc limit 1) as last_run
      from web_actions w left join workspace_secrets s on s.id = w.secret_id and s.organization_id = w.organization_id
      where w.organization_id = ${a.organizationId} ${id ? sql`and w.id = ${id}` : sql``}
      order by lower(w.name)`);
    return rows.map((r) => ({
      id: r.id,
      ...settingsOf(r),
      secretName: r.secret_name,
      usedBy: r.used_by,
      lastRun: r.last_run
        ? {
            status: r.last_run.status,
            at: new Date(r.last_run.at).toISOString(),
          }
        : null,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  }

  /** What is wrong with the settings, including the secret they point at. */
  async function check(
    tx: Tx,
    a: ActionActor,
    s: ActionSettings,
  ): Promise<FieldError[]> {
    const out = problemsWith(s, { allowPrivate: deps.allowPrivate });
    if (s.access.secretId) {
      const rows = await tx.execute<{ kind: string }>(sql`
        select kind from workspace_secrets where id = ${s.access.secretId} and organization_id = ${a.organizationId}`);
      if (!rows[0])
        out.push({
          field: "access.secretId",
          message: "Choose a secret from the list.",
        });
      else if (rows[0].kind !== s.access.type) {
        out.push({
          field: "access.secretId",
          message: `This is not a ${s.access.type} secret. Choose one of that kind.`,
        });
      }
    }
    return out;
  }

  const asConflict = (e: unknown) => {
    if ((e as { cause?: { code?: string } }).cause?.code === "23505") {
      return ApiError.validation([
        {
          field: "name",
          message: "You already have an action with that name.",
        },
      ]);
    }
    return e;
  };

  const columns = (s: ActionSettings) => ({
    inputs: JSON.stringify(s.inputs),
    headers: JSON.stringify(s.headers),
    keep: JSON.stringify(s.keepFields),
  });

  return {
    list: (a: ActionActor) => tenant(a, (tx) => views(tx, a)),

    async get(a: ActionActor, id: string): Promise<ActionView> {
      const v = (await tenant(a, (tx) => views(tx, a, id)))[0];
      if (!v) throw ApiError.notFound("Action");
      return v;
    },

    async create(a: ActionActor, input: ActionInput): Promise<ActionView> {
      const s = withDefaults(input);
      const made = await tenant(a, async (tx) => {
        const problems = await check(tx, a, s);
        if (problems.length) throw ApiError.validation(problems);
        const c = columns(s);
        try {
          const rows = await tx.execute<{ id: string }>(sql`
            insert into web_actions (organization_id, name, description, kind, method, url, inputs, access_type, access_header, secret_id,
              headers, timeout_seconds, tries, retry_writes, keep_fields, failure_line, confirm_first, created_by_user_id, updated_by_user_id)
            values (${a.organizationId}, ${s.name}, ${s.description}, ${s.kind}, ${s.method}, ${s.url}, ${c.inputs}::jsonb, ${s.access.type},
              ${s.access.headerName}, ${s.access.secretId}, ${c.headers}::jsonb, ${s.timeoutSeconds}, ${s.tries}, ${s.retryWrites}, ${c.keep}::jsonb,
              ${s.failureLine}, ${s.confirmFirst}, ${a.userId}, ${a.userId})
            returning id`);
          return (await views(tx, a, rows[0]!.id))[0]!;
        } catch (e) {
          throw asConflict(e);
        }
      });
      await log(a, "integrations.action_created", made.id, s);
      return made;
    },

    async update(
      a: ActionActor,
      id: string,
      input: ActionInput,
    ): Promise<ActionView> {
      const s = withDefaults(input);
      const made = await tenant(a, async (tx) => {
        const cur = await tx.execute(
          sql`select 1 from web_actions where id = ${id} and organization_id = ${a.organizationId} for update`,
        );
        if (!cur[0]) throw ApiError.notFound("Action");
        const problems = await check(tx, a, s);
        if (problems.length) throw ApiError.validation(problems);
        const c = columns(s);
        try {
          await tx.execute(sql`
            update web_actions set name = ${s.name}, description = ${s.description}, kind = ${s.kind}, method = ${s.method}, url = ${s.url},
              inputs = ${c.inputs}::jsonb, access_type = ${s.access.type}, access_header = ${s.access.headerName}, secret_id = ${s.access.secretId},
              headers = ${c.headers}::jsonb, timeout_seconds = ${s.timeoutSeconds}, tries = ${s.tries}, retry_writes = ${s.retryWrites},
              keep_fields = ${c.keep}::jsonb, failure_line = ${s.failureLine}, confirm_first = ${s.confirmFirst},
              updated_by_user_id = ${a.userId}, updated_at = now()
            where id = ${id} and organization_id = ${a.organizationId}`);
        } catch (e) {
          throw asConflict(e);
        }
        return (await views(tx, a, id))[0]!;
      });
      await log(a, "integrations.action_updated", made.id, s);
      return made;
    },

    async remove(a: ActionActor, id: string): Promise<void> {
      const gone = await tenant(a, async (tx) => {
        const rows = await tx.execute<ActionRow>(
          sql`select ${ACTION_COLUMNS} from web_actions where id = ${id} and organization_id = ${a.organizationId}`,
        );
        if (!rows[0]) throw ApiError.notFound("Action");
        await tx.execute(
          sql`delete from web_actions where id = ${id} and organization_id = ${a.organizationId}`,
        );
        return settingsOf(rows[0]);
      });
      await log(a, "integrations.action_deleted", id, gone);
    },

    /**
     * Sends one real request with the values the person typed. A change warns first and sends nothing until the
     * person confirms; every test is one try, with the same request code as a call.
     */
    async test(
      a: ActionActor,
      id: string,
      body: {
        inputs: Record<string, unknown>;
        callerNumber?: string | undefined;
        confirmed?: boolean | undefined;
      },
    ): Promise<TestOutcome> {
      const loaded = await tenant(a, async (tx) => {
        const rows = await tx.execute<ActionRow>(
          sql`select ${ACTION_COLUMNS} from web_actions where id = ${id} and organization_id = ${a.organizationId}`,
        );
        if (!rows[0]) throw ApiError.notFound("Action");
        const s = settingsOf(rows[0]);
        return {
          s,
          secret:
            s.access.secretId && secretsReady()
              ? await openSecret(tx, a.organizationId, s.access.secretId)
              : null,
        };
      });
      const { s } = loaded;
      if (s.kind === "write" && !body.confirmed) {
        return {
          needsConfirmation: true,
          warning: `This will really send the change to ${hostOf(s.url)}. Press Send the change to go ahead.`,
        };
      }
      const { values, problems } = checkInputs(s.inputs, body.inputs, s.url);
      if (problems.length)
        throw ApiError.validation(
          problems.map((p) => ({ field: "inputs", message: p })),
        );

      const callId = `test-${randomUUID()}`;
      const started = Date.now();
      const refuse = (reason: string): TestResult => ({
        ok: false,
        sent: null,
        status: null,
        reply: "",
        assistantSees: "",
        ms: Date.now() - started,
        reason,
      });
      // A double click on "Send the change" is one send: the same change is not sent while it is still being sent.
      const sending = `${a.organizationId}:${id}:${JSON.stringify(values)}`;
      if (s.kind === "write") {
        if (sendingNow.has(sending))
          return refuse("This change is already being sent.");
        sendingNow.add(sending);
      }
      try {
        let result: TestResult;
        if (s.access.type !== "none" && !secretsReady())
          result = refuse(REASONS.secrets_off);
        else {
          const digits = (body.callerNumber ?? "").replace(/\D/g, "");
          const built = prepare(
            s,
            values,
            {
              callId,
              key: idempotencyKey(callId, s.name, values),
              system: {
                callId,
                ...(digits ? { callerNumber: `+${digits}` } : {}),
              },
            },
            loaded.secret,
          );
          if (!built.ok) result = refuse(built.reason);
          else {
            const o = await execute(s, built.req, { safeFetch: send });
            result = {
              ok: o.status === "done",
              sent: shown(built.req),
              status: o.httpStatus,
              reply: o.status === "done" ? o.excerpt : "",
              assistantSees: o.status === "done" ? o.kept : "",
              ms: Date.now() - started,
              reason:
                o.status === "done" ? null : scrub(o.reason, built.req.hide),
            };
          }
        }
        await log(a, "integrations.action_tested", id, s);
        return result;
      } finally {
        sendingNow.delete(sending);
      }
    },
  };
}

export type ActionsService = ReturnType<typeof createActionsService>;
