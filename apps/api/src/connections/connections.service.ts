/**
 * Connections (BRD 05 J12, J6): what the workspace has linked to its own systems, whether each one still works, and the
 * words of the emails an assistant may send.
 *
 *   calendar   the connected calendar (receptionist/): checked by asking it for the next hour's busy times
 *   records    the Zoho Recruit link (connectors/zoho/): its own sync already marks it "needs attention"; read here
 *   email      not connected: real sending waits for a mail account (decision D-8)
 *
 * A daily sweep checks every workspace. The first time a connection goes wrong the owners get one email; it is sent again
 * only after the connection has worked and then failed again. The screens read what the sweep stored, so they stay fast.
 */

import { z } from 'zod';
import { sql, withTenantContext, withoutTenantContext, type Database } from '@platform/db';
import type { NotificationProvider } from '@platform/providers';

import { forbiddenSentences } from '../agents/publish-check.js';
import { ApiError } from '../errors.js';
import type { ReceptionistService } from '../receptionist/receptionist.service.js';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
const DAY = 86_400_000;

export type ConnectionKind = 'calendar' | 'records' | 'email';
export type ConnectionStatus = 'connected' | 'needs_attention' | 'not_connected';

export interface ConnectionView {
  kind: ConnectionKind;
  label: string;
  status: ConnectionStatus;
  /** The sentence the screen shows when something is wrong or missing; null when connected. */
  message: string | null;
  /** When the daily check last looked; null when it has not looked yet (just connected) or there is nothing to check. */
  checkedAt: string | null;
  /** The calendar item only, so a screen can show and change what the receptionist uses. */
  calendar?: CalendarDetails;
}

export interface CalendarDetails {
  /** The signed-in account's email, or null when nothing is connected. */
  account: string | null;
  calendarName: string | null;
  bookingHours: { openHour: number; closeHour: number; workDays: number[] };
  /** Whether this server can connect a calendar at all (the Connect button). */
  connectAvailable: boolean;
}

/** Real sending needs the founder's mail account (D-8). ponytail: when it exists, ask the mail provider here instead. */
export const EMAIL_NOT_CONNECTED = 'Email is not connected yet.';

const LABEL: Record<ConnectionKind, string> = { calendar: 'Calendar', records: 'Zoho Recruit', email: 'Email' };
const NEEDS_ATTENTION = (k: ConnectionKind) => `${LABEL[k]} needs attention. Reconnect it.`;
const NOT_CONNECTED = (k: ConnectionKind) => `${LABEL[k]} is not connected yet.`;

type Actor = { organizationId: string; userId: string };
type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

export interface EmailTemplateView {
  id: string;
  name: string;
  subject: string;
  body: string;
  sendTo: 'caller_address' | 'team_address';
  teamAddress: string | null;
  updatedAt: string;
}

/** What a template may fill in. The call fills these in; anything else would be sent as written, braces and all. */
const VARIABLES = ['first_name', 'name', 'company'];
const VARIABLE = /\{\{\s*([A-Za-z0-9_]*)\s*\}\}/g;

const text = (min: number, max: number, what: string) =>
  z
    .string()
    .trim()
    .min(min, `${what} can't be empty.`)
    .max(max, `${what} can be up to ${max.toLocaleString('en-US')} characters.`)
    // eslint-disable-next-line no-control-regex
    .refine((v) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v), `${what} can't contain control characters.`);

const TemplateFields = z.object({
  name: text(1, 60, 'The name'),
  subject: text(1, 150, 'The subject').refine((v) => !/[\r\n]/.test(v), 'The subject must be one line.'),
  body: text(1, 2000, 'The email'),
  sendTo: z.enum(['caller_address', 'team_address']),
  teamAddress: z.string().trim().email('Enter an email address, like team@company.in.').max(320).nullable().default(null),
});

const refineTemplate = <T extends z.infer<typeof TemplateFields>>(t: T, ctx: z.RefinementCtx) => {
  if (t.sendTo === 'team_address' && !t.teamAddress) {
    ctx.addIssue({ code: 'custom', path: ['teamAddress'], message: 'Enter the address the email goes to.' });
  }
  if (t.sendTo === 'caller_address' && t.teamAddress) {
    ctx.addIssue({ code: 'custom', path: ['teamAddress'], message: 'Leave the address empty: the email goes to the address the caller gives.' });
  }
  for (const field of ['subject', 'body'] as const) {
    const unknown = [...new Set([...t[field].matchAll(VARIABLE)].map((m) => m[1] ?? ''))].filter((v) => !VARIABLES.includes(v.toLowerCase()));
    if (unknown.length) {
      ctx.addIssue({
        code: 'custom',
        path: [field],
        message: `${unknown.map((v) => `{{${v}}}`).join(', ')} is not a name we can fill in. Use {{first_name}}, {{name}} or {{company}}.`,
      });
    } else if (t[field].replace(VARIABLE, '').includes('{{')) {
      ctx.addIssue({ code: 'custom', path: [field], message: 'A {{ }} here is not a name we can fill in. Use letters, digits and underscores only, like {{first_name}}.' });
    }
    if (forbiddenSentences(t[field]).some((s) => s.kind === 'asks')) {
      ctx.addIssue({ code: 'custom', path: [field], message: 'Callers cannot be asked for this over the phone. Take out the code, PIN, password, card, bank or ID number.' });
    }
  }
};

export const EmailTemplateInput = TemplateFields.superRefine(refineTemplate);
export const EmailTemplatePatch = TemplateFields.partial().strict();

export interface ConnectionsDeps {
  database: Database;
  receptionist: Pick<ReceptionistService, 'openCalendar'> & Partial<Pick<ReceptionistService, 'connectAvailable' | 'update'>>;
  notifications?: Pick<NotificationProvider, 'sendEmail'>;
  audit?: { record(entry: { organizationId: string; actorUserId: string | null; eventType: string; resourceType?: string; resourceId?: string; metadata?: Record<string, string | number | boolean | null> }): Promise<void> };
  /** Where "Reconnect it" leads, for the owner's email. */
  webUrl: string;
  now?: () => Date;
  logger?: { warn(obj: object, msg: string): void };
}

export interface ConnectionsService {
  list(actor: Actor): Promise<ConnectionView[]>;
  /** Opening hours and days for bookings: the receptionist's own record, only these three. */
  setCalendarHours(actor: Actor, hours: { openHour: number; closeHour: number; workDays: number[] }): Promise<ConnectionView[]>;
  /** Check one connection now (the Check button). */
  check(actor: Actor, kind: ConnectionKind): Promise<ConnectionView[]>;
  /** The daily check of every workspace. Returns how many connections were checked. Never throws for one workspace's trouble. */
  sweep(): Promise<number>;
  templates: {
    list(actor: Actor): Promise<EmailTemplateView[]>;
    create(actor: Actor, input: z.infer<typeof EmailTemplateInput>): Promise<EmailTemplateView>;
    update(actor: Actor, id: string, patch: z.infer<typeof EmailTemplatePatch>): Promise<EmailTemplateView>;
    remove(actor: Actor, id: string): Promise<void>;
  };
}

type TemplateRow = {
  id: string;
  name: string;
  subject: string;
  body: string;
  send_to: 'caller_address' | 'team_address';
  team_address: string | null;
  updated_at: string;
};

const viewOf = (r: TemplateRow): EmailTemplateView => ({
  id: r.id,
  name: r.name,
  subject: r.subject,
  body: r.body,
  sendTo: r.send_to,
  teamAddress: r.team_address,
  updatedAt: new Date(r.updated_at).toISOString(),
});

export function createConnectionsService(deps: ConnectionsDeps): ConnectionsService {
  const now = deps.now ?? (() => new Date());
  const asOrg = <T>(organizationId: string, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(deps.database.db, { organizationId, userId: SYSTEM_USER }, fn);

  /** Whether each connection exists at all, and what the last check said. */
  async function read(organizationId: string) {
    return asOrg(organizationId, async (tx) => {
      const has = await tx.execute<{ calendar: boolean; records: boolean }>(sql`
        select exists (select 1 from receptionists where organization_id = ${organizationId} and account_token is not null) as calendar,
               exists (select 1 from zoho_connections where organization_id = ${organizationId}) as records`);
      const cal = await tx.execute<{ account_email: string | null; calendar_id: string; open_hour: number; close_hour: number; work_days: number[] }>(sql`
        select account_email, calendar_id, open_hour, close_hour, work_days from receptionists where organization_id = ${organizationId}`);
      const records = await tx.execute<{ status: string }>(sql`select status from zoho_connections where organization_id = ${organizationId}`);
      const health = await tx.execute<{ kind: 'calendar' | 'records'; status: 'connected' | 'needs_attention'; checked_at: string }>(sql`
        select kind, status, checked_at from connection_health where organization_id = ${organizationId}`);
      return { has: has[0]!, cal: cal[0] ?? null, zohoStatus: records[0]?.status ?? null, health: new Map(health.map((h) => [h.kind, h])) };
    });
  }

  async function view(organizationId: string): Promise<ConnectionView[]> {
    const { has, cal, zohoStatus, health } = await read(organizationId);
    const one = (kind: 'calendar' | 'records', exists: boolean, liveStatus: string | null): ConnectionView => {
      if (!exists) return { kind, label: LABEL[kind], status: 'not_connected', message: NOT_CONNECTED(kind), checkedAt: null };
      const h = health.get(kind);
      // Zoho's own sync notices a refused sign-in within minutes; the calendar waits for the daily check.
      const bad = liveStatus === 'needs_attention' || h?.status === 'needs_attention';
      return {
        kind,
        label: LABEL[kind],
        status: bad ? 'needs_attention' : 'connected',
        message: bad ? NEEDS_ATTENTION(kind) : null,
        checkedAt: h ? new Date(h.checked_at).toISOString() : null,
      };
    };
    // The receptionist's defaults (10 to 7, Monday to Saturday) apply until someone changes them (receptionist.service.ts DEFAULTS).
    const calendar: CalendarDetails = {
      account: has.calendar ? cal?.account_email ?? null : null,
      calendarName: has.calendar ? (cal?.calendar_id === 'primary' ? 'Primary calendar' : cal?.calendar_id ?? null) : null,
      bookingHours: { openHour: cal?.open_hour ?? 10, closeHour: cal?.close_hour ?? 19, workDays: cal?.work_days ?? [1, 2, 3, 4, 5, 6] },
      connectAvailable: deps.receptionist.connectAvailable?.() ?? false,
    };
    return [
      { ...one('calendar', has.calendar, null), calendar },
      one('records', has.records, zohoStatus),
      { kind: 'email', label: LABEL.email, status: 'not_connected', message: EMAIL_NOT_CONNECTED, checkedAt: null },
    ];
  }

  async function probeCalendar(organizationId: string): Promise<boolean> {
    const open = await deps.receptionist.openCalendar(organizationId).catch(() => null);
    if (!open?.calendar) return false;
    const from = now();
    // Twice: one slow answer from the calendar is not a broken sign-in.
    for (let i = 0; i < 2; i++) {
      try {
        await open.calendar.busy(open.calendarId, from, new Date(from.getTime() + 3_600_000));
        return true;
      } catch {
        /* try once more */
      }
    }
    return false;
  }

  const owners = (organizationId: string) =>
    asOrg(organizationId, (tx) =>
      tx.execute<{ email: string }>(sql`
        select u.email::text as email
        from organization_memberships m
        join roles r on r.id = m.role_id and r.organization_id is null and r.key = 'owner'
        join users u on u.id = m.user_id
        where m.organization_id = ${organizationId} and m.status = 'active'`),
    );

  /** Stores the check. Returns true when the owners should be told now: it just went wrong and they have not been told. */
  async function store(organizationId: string, kind: 'calendar' | 'records', ok: boolean): Promise<boolean> {
    return asOrg(organizationId, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`health:${organizationId}:${kind}`}))`);
      const status = ok ? 'connected' : 'needs_attention';
      const rows = await tx.execute<{ status: string; notified_at: string | null }>(sql`
        insert into connection_health (organization_id, kind, status, reason, checked_at, status_since)
        values (${organizationId}, ${kind}, ${status}, ${ok ? null : NEEDS_ATTENTION(kind)}, now(), now())
        on conflict (organization_id, kind) do update set
          status = excluded.status, reason = excluded.reason, checked_at = now(),
          status_since = case when connection_health.status = excluded.status then connection_health.status_since else now() end,
          notified_at = case when excluded.status = 'connected' then null else connection_health.notified_at end
        returning status, notified_at`);
      return !ok && rows[0]?.notified_at === null;
    });
  }

  async function tell(organizationId: string, kind: 'calendar' | 'records') {
    if (!deps.notifications) return;
    const to = await owners(organizationId);
    if (to.length === 0) return;
    const what = kind === 'calendar' ? 'your calendar' : 'Zoho Recruit';
    const effect =
      kind === 'calendar'
        ? 'Assistants that book appointments cannot book, move or cancel until it is reconnected. They take a message instead.'
        : 'New applications and notes on calls are not passing between the two until it is reconnected.';
    let sent = 0;
    for (const { email } of to) {
      try {
        await deps.notifications.sendEmail({
          to: email,
          subject: `${LABEL[kind]} needs attention`,
          text: `We could not reach ${what} any more, so the connection no longer works.\n\n${effect}\n\nTo fix it, open Settings, then Connections, and reconnect it:\n${deps.webUrl.replace(/\/+$/, '')}/settings/connections`,
          idempotencyKey: `connection:${organizationId}:${kind}:${Math.floor(now().getTime() / DAY)}:${email}`,
        });
        sent++;
      } catch (err) {
        deps.logger?.warn({ err: (err as Error).message, kind }, 'connections.notice_failed');
      }
    }
    // Told once: only when somebody got the email. A failure leaves it open, so tomorrow's check tries again.
    if (sent > 0) {
      await asOrg(organizationId, (tx) =>
        tx.execute(sql`update connection_health set notified_at = now() where organization_id = ${organizationId} and kind = ${kind}`),
      );
    }
  }

  async function checkOne(organizationId: string, kind: 'calendar' | 'records') {
    let ok: boolean;
    if (kind === 'calendar') ok = await probeCalendar(organizationId);
    else {
      const r = await asOrg(organizationId, (tx) =>
        tx.execute<{ status: string }>(sql`select status from zoho_connections where organization_id = ${organizationId}`),
      );
      ok = r[0]?.status === 'connected';
    }
    if (await store(organizationId, kind, ok)) await tell(organizationId, kind);
  }

  async function checkWorkspace(organizationId: string): Promise<number> {
    const { has } = await read(organizationId);
    let n = 0;
    for (const kind of ['calendar', 'records'] as const) {
      if (!has[kind]) continue;
      try {
        await checkOne(organizationId, kind);
        n++;
      } catch (err) {
        deps.logger?.warn({ err: (err as Error).message, kind }, 'connections.check_failed');
      }
    }
    return n;
  }

  const templateAudit = (a: Actor, eventType: string, id: string, name: string) =>
    deps.audit?.record({ organizationId: a.organizationId, actorUserId: a.userId, eventType, resourceType: 'email_template', resourceId: id, metadata: { name } });

  const columns = sql`id, name, subject, body, send_to, team_address, updated_at::text`;

  /** A name already used: the database's unique index decides, so two saves at once cannot both win. */
  const nameTaken = (err: unknown): unknown => {
    const duplicate = [err, (err as { cause?: unknown } | null)?.cause].some((e) => (e as { code?: string } | null)?.code === '23505');
    return duplicate ? ApiError.validation([{ field: 'name', message: 'You already have an email template with this name.' }]) : err;
  };
  const listTemplates = async (actor: Actor) =>
    (
      await asOrg(actor.organizationId, (tx) =>
        tx.execute<TemplateRow>(sql`select ${columns} from email_templates where organization_id = ${actor.organizationId} order by lower(name)`),
      )
    ).map(viewOf);

  return {
    list: (actor) => view(actor.organizationId),

    async setCalendarHours(actor, hours) {
      const { has } = await read(actor.organizationId);
      if (!has.calendar || !deps.receptionist.update) throw ApiError.conflict(NOT_CONNECTED('calendar'));
      await deps.receptionist.update(actor, hours);
      return view(actor.organizationId);
    },

    async check(actor, kind) {
      if (kind === 'email') return view(actor.organizationId);
      const { has } = await read(actor.organizationId);
      if (has[kind]) await checkOne(actor.organizationId, kind);
      return view(actor.organizationId);
    },

    // ponytail: one workspace after another, once a day; fine for hundreds. Past thousands, list only workspaces with a connection and run them in parallel.
    async sweep() {
      const orgs = await withoutTenantContext(deps.database.db, (tx) => tx.execute<{ id: string }>(sql`select id from organizations`));
      let n = 0;
      for (const o of orgs) n += await checkWorkspace(o.id);
      return n;
    },

    templates: {
      list: listTemplates,

      async create(actor, input) {
        const rows = await asOrg(actor.organizationId, (tx) =>
          tx.execute<TemplateRow>(sql`
            insert into email_templates (organization_id, name, subject, body, send_to, team_address, created_by_user_id)
            values (${actor.organizationId}, ${input.name}, ${input.subject}, ${input.body}, ${input.sendTo}, ${input.teamAddress},
                    (select id from users where id = ${actor.userId}))
            returning ${columns}`),
        ).catch((err: unknown) => {
          throw nameTaken(err);
        });
        const made = viewOf(rows[0]!);
        await templateAudit(actor, 'integrations.email_template_created', made.id, made.name);
        return made;
      },

      async update(actor, id, patch) {
        const current = (await listTemplates(actor)).find((t) => t.id === id);
        if (!current) throw ApiError.notFound('Email template');
        const merged = EmailTemplateInput.safeParse({ ...current, ...patch });
        if (!merged.success) {
          throw ApiError.validation(merged.error.issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message })));
        }
        const t = merged.data;
        const rows = await asOrg(actor.organizationId, (tx) =>
          tx.execute<TemplateRow>(sql`
            update email_templates
            set name = ${t.name}, subject = ${t.subject}, body = ${t.body}, send_to = ${t.sendTo}, team_address = ${t.teamAddress}, updated_at = now()
            where id = ${id} and organization_id = ${actor.organizationId}
            returning ${columns}`),
        ).catch((err: unknown) => {
          throw nameTaken(err);
        });
        if (!rows[0]) throw ApiError.notFound('Email template');
        await templateAudit(actor, 'integrations.email_template_updated', id, t.name);
        return viewOf(rows[0]);
      },

      async remove(actor, id) {
        const rows = await asOrg(actor.organizationId, (tx) =>
          tx.execute<{ name: string }>(sql`delete from email_templates where id = ${id} and organization_id = ${actor.organizationId} returning name`),
        );
        if (!rows[0]) throw ApiError.notFound('Email template');
        await templateAudit(actor, 'integrations.email_template_deleted', id, rows[0].name);
      },
    },
  };
}
