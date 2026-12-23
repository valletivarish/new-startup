/**
 * Receptionist: HRVoice answers a business's incoming calls when the caller is not a candidate
 * (a clinic's patients, say). Books, moves and cancels appointments in the owner's connected
 * calendar, reads the owner's notes to callers, takes messages, and after every call emails the
 * owner and adds a row to the call log.
 *
 * Tools sit behind ports.ts: this file never names a vendor. The owner's account secret is sealed
 * (connectors/zoho/seal.ts). The sign-in state is sealed too and carries the company, the person and
 * an expiry; the callback arrives with that person's cookie, so it is checked against them.
 *
 * Only calls to a number that names one company reach the receptionist (a number assigned to it,
 * or its own number forwarded to us): a shared HRVoice number can't say whose clinic was called.
 */

import { sql, withTenantContext, withoutTenantContext, type Database } from '@platform/db';
import type { CreditsService } from '../credits/credits.service.js';
import type { NotificationProvider } from '@platform/providers';

import { AgentConfiguration } from '../agents/configuration.js';
import { compilePlan } from '../calls/compile-plan.js';
import { ApiError } from '../errors.js';
import type { Sealer } from '../connectors/zoho/seal.js';
import { plainCallVoice } from '../providers/elevenlabs/voice-session.service.js';
import { resolveVoice, resolveVoiceStyle, voiceSpeaker } from '../hiring/voice.js';
import type { CalendarProvider, ToolsAccount, ToolsAccountProvider } from './ports.js';
import {
  CALENDAR_DOWN,
  receptionistPrompt,
  runTool,
  TOOL_SCHEMAS,
  WRITE_TOOLS,
  withTimeout,
  type CallAction,
  type ReceptionistSettings,
} from './tools.js';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
const STATE_TTL_MS = 10 * 60_000;
const LOG_HEADER = ['When', 'Caller', 'What happened', 'Length (seconds)'];

type Actor = { organizationId: string; userId: string };

export interface ReceptionistView {
  enabled: boolean;
  notes: string;
  openHour: number;
  closeHour: number;
  workDays: number[];
  slotMinutes: number;
  notifyEmail: string | null;
  /** The connected account, or null. */
  account: { email: string; label: string } | null;
  /** What the owner can connect ("Google Calendar and Google Sheets"); null when nothing is set up on this server. */
  connectLabel: string | null;
  /**
   * The workspace's Reception assistant (M10): this page and that assistant's Set up page are one thing. The business facts
   * here (hours, notes, calendar, who is emailed) are read and written by both; how it sounds, greets and ends comes from the assistant.
   */
  assistantId: string | null;
}

export type ReceptionistUpdate = Partial<Omit<ReceptionistView, 'account' | 'connectLabel'>>;

export const CONNECT_RETURNS = ['connections', 'receptionist'] as const;
export type ConnectReturn = (typeof CONNECT_RETURNS)[number];

export type ConnectResult = 'connected' | 'denied' | 'expired' | 'failed';

/** The incoming call as the receptionist needs it. */
export interface ReceptionCall {
  provider: string;
  callId: string;
  /** Digits, country code first. */
  callerPhone: string;
  calledNumber: string;
  forwardedFrom: string | null;
}

export interface OpenCalendar {
  calendar: CalendarProvider | null;
  calendarId: string;
  /** India time, whole hours; ISO days (1 = Monday). */
  hours: { openHour: number; closeHour: number; workDays: number[] };
}

export interface ReceptionistService {
  get(actor: Actor): Promise<ReceptionistView>;
  update(actor: Actor, input: ReceptionistUpdate): Promise<ReceptionistView>;
  /** `returnTo`: the page the sign-in comes back to; the receptionist's own page when none is given. */
  startConnect(actor: Actor, returnTo?: ConnectReturn): Promise<{ url: string }>;
  /** Where this sign-in goes back to (from its sealed state); the receptionist's page when it cannot say. */
  returnPage(state: string | undefined): ConnectReturn;
  /** Whether this server can connect a calendar at all. */
  connectAvailable(): boolean;
  finishConnect(actor: Actor, query: Record<string, string | undefined>): Promise<ConnectResult>;
  disconnect(actor: Actor): Promise<void>;
  /** True when a receptionist session now waits under call.callId for the media stream. */
  answer(call: ReceptionCall): Promise<boolean>;
  /** `signal` aborts when the call gave up waiting: a late tool then writes nothing. */
  runTool(organizationId: string, voiceSessionId: string, name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>>;
  /**
   * The workspace's connected calendar and the hours it may be booked in, for any assistant that has a calendar (calendar-tools.ts).
   * `calendar` is null when none is connected. Never throws for a missing connection.
   */
  openCalendar(organizationId: string): Promise<OpenCalendar>;
  /** After the call: email the owner and add a call-log row. Never throws. */
  afterCall(organizationId: string, voiceSessionId: string): Promise<void>;
  /** A message taken on an assistant's call: emailed to the address the workspace chose for messages. Never throws. */
  notifyMessage(organizationId: string, voiceSessionId: string, saved: { message: string; question: string | null }): Promise<void>;
}

export interface ReceptionistDeps {
  database: Database;
  /** The adapters this server can connect, by id; the first configured one is offered. */
  providers: ToolsAccountProvider[];
  sealer: Sealer;
  redirectUri: string;
  notifications: Pick<NotificationProvider, 'sendEmail'>;
  now?: () => Date;
  /** How long a calendar call may take before the caller is offered a message (default tools.ts CALENDAR_TIMEOUT_MS). */
  calendarTimeoutMs?: number;
  logger?: { warn(obj: object, msg: string): void };
  /** Minutes: a reception call is admitted only while the company has some left. */
  credits?: Pick<CreditsService, 'reserve' | 'maxCallSeconds'>;
  /** Answer for a company number nobody has proven yet. Off in production: a number is answered only after the phone check (0057). */
  allowUnprovenCompanyPhone?: boolean;
}

type Row = {
  enabled: boolean;
  notes: string;
  open_hour: number;
  close_hour: number;
  work_days: number[];
  slot_minutes: number;
  notify_email: string | null;
  account_provider: string | null;
  account_email: string | null;
  account_token: string | null;
  calendar_id: string;
  sheet_id: string | null;
  business_name: string;
};

const DEFAULTS: Omit<Row, 'business_name'> = {
  enabled: false,
  notes: '',
  open_hour: 10,
  close_hour: 19,
  work_days: [1, 2, 3, 4, 5, 6],
  slot_minutes: 15,
  notify_email: null,
  account_provider: null,
  account_email: null,
  account_token: null,
  calendar_id: 'primary',
  sheet_id: null,
};

/** Same call, same write tool, same arguments: one answer (the model or the voice loop may fire it twice). */
const DEDUPE_TTL_MS = 30 * 60_000;

/** Arguments as a stable key: sorted keys, trimmed lower-case strings. */
function argsKey(args: Record<string, unknown>): string {
  return JSON.stringify(
    Object.keys(args)
      .sort()
      .map((k) => [k, typeof args[k] === 'string' ? (args[k] as string).trim().toLowerCase() : args[k]]),
  );
}

export function createReceptionistService(deps: ReceptionistDeps): ReceptionistService {
  const now = deps.now ?? (() => new Date());
  // ponytail: per process, in memory; a second API instance would need this in the database.
  const done = new Map<string, { at: number; result: Promise<Record<string, unknown>> }>();
  const offered = () => deps.providers.find((p) => p.configured()) ?? null;
  const providerFor = (id: string | null) => deps.providers.find((p) => p.id === id && p.configured()) ?? null;
  const asOrg = <T>(organizationId: string, fn: Parameters<typeof withTenantContext<T>>[2]) =>
    withTenantContext(deps.database.db, { organizationId, userId: SYSTEM_USER }, fn);

  async function load(organizationId: string): Promise<Row> {
    const rows = await asOrg(organizationId, (tx) =>
      tx.execute<Row>(sql`
        select r.enabled, r.notes, r.open_hour, r.close_hour, r.work_days, r.slot_minutes, r.notify_email,
               r.account_provider, r.account_email, r.account_token, r.calendar_id, r.sheet_id, o.name as business_name
        from organizations o left join receptionists r on r.organization_id = o.id
        where o.id = ${organizationId}
      `),
    );
    const r = rows[0];
    if (!r) throw ApiError.notFound('Company');
    // A company that never opened the receptionist has no row yet: the defaults apply.
    return r.enabled === null ? { ...DEFAULTS, business_name: r.business_name } : r;
  }

  /** The workspace's Reception assistant: its published settings when it has them, else just its id (a draft, or settings from before). */
  async function receptionAssistant(organizationId: string) {
    const rows = await asOrg(organizationId, (tx) =>
      tx.execute<{ id: string; status: string; version_id: string | null; configuration: unknown }>(sql`
        select a.id, a.status, v.id as version_id, v.configuration
        from agents a
        left join agent_versions v on v.id = a.current_version_id and v.organization_id = a.organization_id
        where a.organization_id = ${organizationId} and a.status <> 'archived'
          and exists (select 1 from agent_versions s where s.agent_id = a.id and s.organization_id = a.organization_id
                      and s.configuration->>'startingPoint' = 'reception')
        order by (a.status = 'published') desc, a.created_at
        limit 1`),
    );
    const row = rows[0];
    if (!row) return null;
    const parsed = row.status === 'published' && row.version_id ? AgentConfiguration.safeParse(row.configuration) : null;
    return { id: row.id, versionId: row.version_id, config: parsed?.success ? parsed.data : null };
  }

  function view(r: Row, assistantId: string | null): ReceptionistView {
    const p = providerFor(r.account_provider);
    return {
      enabled: r.enabled,
      notes: r.notes,
      openHour: r.open_hour,
      closeHour: r.close_hour,
      workDays: r.work_days,
      slotMinutes: r.slot_minutes,
      notifyEmail: r.notify_email,
      account: r.account_token && r.account_email ? { email: r.account_email, label: p?.label ?? '' } : null,
      connectLabel: offered()?.label ?? null,
      assistantId,
    };
  }

  function settings(r: Row): ReceptionistSettings {
    return {
      businessName: r.business_name,
      notes: r.notes,
      openHour: r.open_hour,
      closeHour: r.close_hour,
      workDays: r.work_days,
      slotMinutes: r.slot_minutes,
      calendarId: r.calendar_id,
    };
  }

  function account(r: Row): ToolsAccount | null {
    const p = providerFor(r.account_provider);
    if (!p || !r.account_token) return null;
    try {
      return p.open(deps.sealer.open(r.account_token));
    } catch {
      return null;
    }
  }

  async function upsert(organizationId: string, set: Partial<typeof DEFAULTS>) {
    const r = { ...DEFAULTS, ...(await load(organizationId)), ...set };
    await asOrg(organizationId, (tx) =>
      tx.execute(sql`
        insert into receptionists (organization_id, enabled, notes, open_hour, close_hour, work_days, slot_minutes,
          notify_email, account_provider, account_email, account_token, calendar_id, sheet_id, updated_at)
        values (${organizationId}, ${r.enabled}, ${r.notes}, ${r.open_hour}, ${r.close_hour},
          ${`{${r.work_days.join(',')}}`}::smallint[], ${r.slot_minutes}, ${r.notify_email}, ${r.account_provider},
          ${r.account_email}, ${r.account_token}, ${r.calendar_id}, ${r.sheet_id}, now())
        on conflict (organization_id) do update set
          enabled = excluded.enabled, notes = excluded.notes, open_hour = excluded.open_hour,
          close_hour = excluded.close_hour, work_days = excluded.work_days, slot_minutes = excluded.slot_minutes,
          notify_email = excluded.notify_email, account_provider = excluded.account_provider,
          account_email = excluded.account_email, account_token = excluded.account_token,
          calendar_id = excluded.calendar_id, sheet_id = excluded.sheet_id, updated_at = now()
      `),
    );
  }

  /** A new or removed account starts a new history: the daily check has not seen it yet (connections/connections.service.ts). */
  const forgetHealth = (organizationId: string) =>
    asOrg(organizationId, (tx) =>
      tx.execute(sql`delete from connection_health where organization_id = ${organizationId} and kind = 'calendar'`),
    ).catch((err: unknown) => deps.logger?.warn({ err }, 'receptionist.health_reset_failed'));

  async function snapshotOf(organizationId: string, voiceSessionId: string) {
    const rows = await asOrg(organizationId, (tx) =>
      tx.execute<{ provision_snapshot: Record<string, unknown> | null; duration_seconds: number | null; transcript: unknown }>(sql`
        select provision_snapshot, duration_seconds, transcript from voice_sessions
        where id = ${voiceSessionId} and organization_id = ${organizationId}
      `),
    );
    return rows[0] ?? null;
  }

  /** One tool call, the caller's number taken from the call itself. Never throws. */
  async function run(organizationId: string, voiceSessionId: string, name: string, args: Record<string, unknown>, signal?: AbortSignal) {
    try {
      const r = await load(organizationId);
      const snap = (await snapshotOf(organizationId, voiceSessionId))?.provision_snapshot ?? {};
      const actions = (Array.isArray(snap['actions']) ? snap['actions'] : []) as CallAction[];
      const calendar = account(r)?.calendar ?? null;
      return await runTool(name, args, {
        settings: settings(r),
        calendar: calendar && withTimeout(calendar, deps.calendarTimeoutMs),
        callerPhone: String(snap['callerPhone'] ?? ''),
        now: now(),
        messagesTaken: actions.filter((a) => a.kind === 'message').length,
        lockKey: organizationId,
        ...(signal ? { signal } : {}),
        record: async (action) => {
          await asOrg(organizationId, (tx) =>
            tx.execute(sql`
              update voice_sessions
              set provision_snapshot = jsonb_set(provision_snapshot, '{actions}',
                    coalesce(provision_snapshot->'actions', '[]'::jsonb) || ${JSON.stringify([action])}::jsonb)
              where id = ${voiceSessionId} and organization_id = ${organizationId}
            `),
          );
        },
      });
    } catch (err) {
      deps.logger?.warn({ err, tool: name }, 'receptionist.tool_failed');
      return { ok: false, error: CALENDAR_DOWN };
    }
  }

  return {
    async get(actor) {
      return view(await load(actor.organizationId), (await receptionAssistant(actor.organizationId))?.id ?? null);
    },

    async update(actor, input) {
      const set: Partial<typeof DEFAULTS> = {};
      if (input.enabled !== undefined) set.enabled = input.enabled;
      if (input.notes !== undefined) set.notes = input.notes;
      if (input.openHour !== undefined) set.open_hour = input.openHour;
      if (input.closeHour !== undefined) set.close_hour = input.closeHour;
      if (input.workDays !== undefined) set.work_days = [...new Set(input.workDays)].sort();
      if (input.slotMinutes !== undefined) set.slot_minutes = input.slotMinutes;
      if (input.notifyEmail !== undefined) set.notify_email = input.notifyEmail;
      const merged = { ...(await load(actor.organizationId)), ...set };
      if (merged.open_hour >= merged.close_hour) {
        throw ApiError.validation([{ field: 'closeHour', message: 'Closing time must be after opening time.' }]);
      }
      await upsert(actor.organizationId, set);
      return view(await load(actor.organizationId), (await receptionAssistant(actor.organizationId))?.id ?? null);
    },

    async startConnect(actor, returnTo) {
      const p = offered();
      if (!p) throw ApiError.conflict('Connecting a calendar is not set up on this server yet.');
      const state = deps.sealer.seal(
        JSON.stringify({ o: actor.organizationId, u: actor.userId, p: p.id, x: now().getTime() + STATE_TTL_MS, ...(returnTo ? { r: returnTo } : {}) }),
      );
      return { url: p.authorizeUrl(state, deps.redirectUri) };
    },

    returnPage(state) {
      try {
        const r = (JSON.parse(deps.sealer.open(state ?? '')) as { r?: unknown }).r;
        return r === 'connections' ? 'connections' : 'receptionist';
      } catch {
        return 'receptionist';
      }
    },

    connectAvailable: () => offered() !== null,

    async finishConnect(actor, q) {
      if (q['error']) return 'denied';
      let s: { o: string; u: string; p: string; x: number };
      try {
        s = JSON.parse(deps.sealer.open(q['state'] ?? ''));
      } catch {
        return 'expired';
      }
      if (s.o !== actor.organizationId || s.u !== actor.userId || s.x < now().getTime()) return 'expired';
      const p = providerFor(s.p);
      if (!p || !q['code']) return 'failed';
      try {
        const { email, secret } = await p.connect(q['code'], deps.redirectUri);
        const r = await load(actor.organizationId);
        // A fresh call log in the newly connected account (best effort: calls still work without one).
        const sheetId = await p
          .open(secret)
          .log.create(`${r.business_name}: calls answered by HRVoice`, LOG_HEADER)
          .catch(() => null);
        await upsert(actor.organizationId, {
          account_provider: p.id,
          account_email: email,
          account_token: deps.sealer.seal(secret),
          calendar_id: 'primary',
          sheet_id: sheetId,
        });
        await forgetHealth(actor.organizationId);
        return 'connected';
      } catch (err) {
        deps.logger?.warn({ err }, 'receptionist.connect_failed');
        return 'failed';
      }
    },

    async disconnect(actor) {
      await upsert(actor.organizationId, { account_provider: null, account_email: null, account_token: null, sheet_id: null });
      await forgetHealth(actor.organizationId);
    },

    async answer(call) {
      const orgs = await withoutTenantContext(deps.database.db, (tx) =>
        tx.execute<{ organization_id: string; company_phone: string | null }>(sql`
          select organization_id, company_phone from incoming_call_org(${call.calledNumber}, ${call.forwardedFrom ?? ''}, ${deps.allowUnprovenCompanyPhone ?? false})
        `),
      );
      const org = orgs[0];
      if (!org) return false;
      const r = await load(org.organization_id);
      if (!r.enabled) return false;

      // The session hangs off the company's engine agent (every workspace has one), like a screening.
      const agents = await asOrg(org.organization_id, (tx) =>
        tx.execute<{ agent_id: string; version_id: string; default_voice: string | null }>(sql`
          select a.id as agent_id, a.current_version_id as version_id, o.default_voice_id as default_voice
          from organizations o join agents a on a.id = o.engine_agent_id and a.organization_id = o.id
          where o.id = ${org.organization_id} and a.current_version_id is not null
        `),
      );
      const agent = agents[0];
      if (!agent) return false;

      // ponytail: reception answers in English whatever language the assistant is set to; a language needs its greeting translated
      // (calls/agent-calls.service.ts does it with the model) and the listener and voice chosen for it (own-loop/call-voice.ts).
      // The Reception assistant, once published, decides how the call sounds and opens and ends (M10); the business facts stay in `r`.
      const reception = await receptionAssistant(org.organization_id);
      const style = reception?.config
        ? compilePlan({ config: reception.config, contact: null, company: r.business_name, canCallBack: false })
        : null;
      // A receptionist that existed before Anika became the default keeps Kore (1 minute a minute) until someone picks a voice.
      const persona = resolveVoice(style?.voice ?? null, agent.default_voice ?? (style ? null : 'kore'));
      const voice = plainCallVoice(persona);
      const connected = account(r) !== null;
      const s = settings(r);
      const snapshot = {
        kind: 'receptionist',
        direction: 'inbound',
        callerPhone: call.callerPhone,
        callerNumber: `+${call.calledNumber}`,
        answeredNumber: `+${org.company_phone ?? call.calledNumber}`,
        phoneProvider: call.provider,
        // The stored script is untouched; the assistant's own words about how to sound are added after it.
        agentPrompt: [receptionistPrompt(s, now(), connected), style?.manner].filter(Boolean).join('\n\n'),
        firstMessage: style?.firstMessage ?? `Hello, ${s.businessName}. This is HRVoice, the automated assistant. How can I help you?`,
        ...(style?.closing ? { closing: style.closing } : {}),
        ...(style ? { pace: style.pace } : {}),
        screeningLanguage: 'en',
        voiceId: voice.voiceId,
        ...(voice.premium ? { premium: true } : {}),
        speaker: voiceSpeaker(persona),
        voiceStyle: style ? resolveVoiceStyle(style.style) : 'professional',
        evaluationCriteria: [],
        // The tools this call may run: pinned here, so the plan, not the kind of call, decides.
        tools: TOOL_SCHEMAS.map((t) => t.name),
        actions: [] as CallAction[],
      };
      await asOrg(org.organization_id, async (tx) => {
        // Throws when out of minutes: the caller hears the short message instead.
        await deps.credits?.reserve(tx, org.organization_id, now());
        // The assistant's own length, never above the workspace's longest call.
        const longest = deps.credits ? await deps.credits.maxCallSeconds(tx, org.organization_id) : null;
        const own = style?.maxCallSeconds ?? null;
        if (longest !== null || own !== null) Object.assign(snapshot, { maxCallSeconds: Math.min(longest ?? own!, own ?? longest!) });
        const sessions = await tx.execute<{ id: string }>(sql`
          insert into agent_sessions (organization_id, agent_id, agent_version_id, channel)
          values (${org.organization_id}, ${reception?.config ? reception.id : agent.agent_id}, ${reception?.config ? reception.versionId : agent.version_id}, 'phone')
          returning id
        `);
        await tx.execute(sql`
          insert into voice_sessions (organization_id, session_id, provider, engine, status, external_conversation_id,
                                      provision_snapshot)
          values (${org.organization_id}, ${sessions[0]!.id}, 'own_loop',
                  ${voice.engine}, 'pending', ${call.callId},
                  ${JSON.stringify(snapshot)}::jsonb)
        `);
      });
      return true;
    },

    async runTool(organizationId, voiceSessionId, name, args, signal) {
      if (!WRITE_TOOLS.has(name)) return run(organizationId, voiceSessionId, name, args, signal);
      const t = now().getTime();
      for (const [k, v] of done) if (t - v.at > DEDUPE_TTL_MS) done.delete(k);
      const key = `${voiceSessionId}|${name}|${argsKey(args)}`;
      const hit = done.get(key);
      if (hit) return hit.result;
      const result = run(organizationId, voiceSessionId, name, args, signal);
      done.set(key, { at: t, result });
      // Only a success is final: a failed write may be tried again.
      void result.then((r) => r['ok'] === true || done.delete(key), () => done.delete(key));
      return result;
    },

    async openCalendar(organizationId) {
      const r = await load(organizationId);
      const calendar = account(r)?.calendar ?? null;
      return {
        calendar: calendar && withTimeout(calendar, deps.calendarTimeoutMs),
        calendarId: r.calendar_id,
        hours: { openHour: r.open_hour, closeHour: r.close_hour, workDays: r.work_days },
      };
    },

    async notifyMessage(organizationId, voiceSessionId, saved) {
      try {
        const r = await load(organizationId);
        if (!r.notify_email) return;
        const rows = await asOrg(organizationId, (tx) =>
          tx.execute<{ name: string | null; phone: string | null; assistant: string | null; is_test: boolean }>(sql`
            select ct.name, ct.phone, ag.name as assistant, vs.is_test
            from voice_sessions vs
            left join contacts ct on ct.id = vs.contact_id and ct.organization_id = vs.organization_id
            left join agent_sessions s on s.id = vs.session_id and s.organization_id = vs.organization_id
            left join agents ag on ag.id = s.agent_id and ag.organization_id = s.organization_id
            where vs.id = ${voiceSessionId} and vs.organization_id = ${organizationId}`),
        );
        const c = rows[0];
        // The number is shown by its last four digits: the full number is for people allowed to see it, on the call's page.
        const who = c?.is_test ? 'a practice call' : [c?.name, c?.phone ? `number ending ${c.phone.replace(/\D/g, '').slice(-4)}` : ''].filter(Boolean).join(', ') || 'a caller';
        await deps.notifications.sendEmail({
          to: r.notify_email,
          subject: `Message for ${r.business_name}`,
          text: `${c?.assistant ?? 'HRVoice'} took a message from ${who}.\n\n${saved.question ? `Question it could not answer: ${saved.question}\n\n` : ''}Message: ${saved.message}\n\nThe full number and the call are on the Calls page.`,
        });
      } catch (err) {
        deps.logger?.warn({ err }, 'receptionist.message_email_failed');
      }
    },

    async afterCall(organizationId, voiceSessionId) {
      try {
        const r = await load(organizationId);
        const v = await snapshotOf(organizationId, voiceSessionId);
        const snap = v?.provision_snapshot ?? {};
        const actions = (Array.isArray(snap['actions']) ? snap['actions'] : []) as CallAction[];
        const caller = `+${String(snap['callerPhone'] ?? '')}`;
        const lines = actions.map((a) => {
          const what = { booked: 'Booked', moved: 'Moved', cancelled: 'Cancelled', message: 'Message' }[a.kind];
          return `${what}: ${a.text}`;
        });
        const summary = lines.length ? lines.join('\n') : 'No booking or message. The caller asked a question HRVoice answered.';
        const when = now().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

        if (r.notify_email) {
          const transcript = (Array.isArray(v?.transcript) ? v.transcript : [])
            .map((t: { role?: string; message?: string }) => `${t.role === 'agent' ? 'HRVoice' : 'Caller'}: ${t.message ?? ''}`)
            .join('\n');
          await deps.notifications
            .sendEmail({
              to: r.notify_email,
              subject: actions.some((a) => a.kind === 'message')
                ? `Message from ${caller}`
                : `Call from ${caller}`,
              text: `HRVoice answered a call to ${r.business_name} from ${caller} at ${when}.\n\n${summary}\n\nThe call:\n${transcript}`,
            })
            .catch((err: unknown) => deps.logger?.warn({ err }, 'receptionist.email_failed'));
        }
        const acc = account(r);
        if (acc && r.sheet_id) {
          await acc.log
            .append(r.sheet_id, [when, caller, summary, String(v?.duration_seconds ?? '')])
            .catch((err: unknown) => deps.logger?.warn({ err }, 'receptionist.log_failed'));
        }
      } catch (err) {
        deps.logger?.warn({ err }, 'receptionist.after_call_failed');
      }
    },
  };
}

export { TOOL_SCHEMAS };
