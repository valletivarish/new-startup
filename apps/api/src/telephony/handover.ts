/**
 * Passing a live call to a person (04 F6). The assistant says it is connecting the caller, a person's phone rings for
 * at most 20 seconds, and the two are joined: straight across, or with the assistant introducing the caller first.
 * When the line is busy, not answered or fails, the caller stays with the assistant, and the call is marked
 * "Needs a person" so the team sees it.
 *
 * It is OFF for customers (`available()` is false) until it has worked on one real Indian number: it needs the switch
 * HANDOVER_ENABLED and a `HandoverLine`. There is no line behind the real carriers yet: their transfer is not
 * documented in this repo (docs/platform/02-telephony-and-rules.md: "test on a real number before promising"), so the
 * tests use a fake one. The adapter is written when the supplier's call control has been read and tried.
 *
 * Limits: 20 seconds of ringing; one hand-over per call at a time (a unique index, so two requests cannot both ring);
 * never to the caller's own number; never to a number the call gate would refuse (a number that is blocked, opted out,
 * or in a country we do not call). The gate's calling hours do not apply: the person is the company's own team.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { toCallE164 } from '../contacts/phone.js';
import type { CallGate } from '../contacts/types.js';

export const RING_SECONDS = 20;
const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';

/** The phone line as hand-over needs it. One adapter per carrier, written against that carrier's documented call control. */
export interface HandoverLine {
  /**
   * Ring `to` from `from` for at most `ringSeconds` and, when someone answers, join them to the live call `callId`
   * (with `introduce`, the assistant tells the person who is calling first). The caller stays on the line while it
   * rings. After 'connected' the assistant stops listening and recording (the default until a lawyer says otherwise).
   */
  connect(req: { provider: string; callId: string; from: string; to: string; ringSeconds: number; introduce: boolean }): Promise<'connected' | 'busy' | 'no_answer' | 'failed'>;
}

export type HandoverRefusal = 'not_available' | 'call_not_live' | 'already_ringing' | 'own_number' | 'number_refused' | 'bad_number';
export type HandoverResult =
  | { ok: true }
  /** The line did not connect: the caller is back with the assistant, who offers a message or a callback. */
  | { ok: false; reason: 'busy' | 'no_answer' | 'failed'; backWithAssistant: true }
  | { ok: false; reason: HandoverRefusal; backWithAssistant: true };

export interface Handover {
  /** False while the real line is not proven: the screens say "not available yet". */
  available(): boolean;
  request(
    call: { organizationId: string; voiceSessionId: string },
    to: string,
    mode: 'straight' | 'introduced',
  ): Promise<HandoverResult>;
}

const digitsOf = (v: unknown) => String(v ?? '').replace(/\D/g, '');

export function createHandover(deps: {
  database: Database;
  gate: CallGate;
  /** HANDOVER_ENABLED. */
  enabled: boolean;
  line: HandoverLine | null;
  now?: () => Date;
  /** The longest the line may take to answer for itself: the ring time and a little more. Tests shorten it. */
  waitMs?: number;
}): Handover {
  const now = deps.now ?? (() => new Date());
  const available = () => deps.enabled && deps.line !== null;
  const refuse = (reason: HandoverRefusal): HandoverResult => ({ ok: false, reason, backWithAssistant: true });

  return {
    available,

    async request(call, to, mode) {
      const line = deps.line;
      if (!available() || !line) return refuse('not_available');
      const actor = { organizationId: call.organizationId, userId: SYSTEM_USER };
      const tenant = <T>(fn: Parameters<typeof withTenantContext<T>>[2]) => withTenantContext(deps.database.db, actor, fn);

      const e164 = toCallE164(to);
      if (!e164) return refuse('bad_number');

      const rows = await tenant((tx) =>
        tx.execute<{ status: string; carrier_call_id: string | null; provider: string | null; caller: string | null; contact_phone: string | null; answered: string | null }>(sql`
          select vs.status, vs.external_conversation_id as carrier_call_id,
                 vs.provision_snapshot->>'phoneProvider' as provider,
                 vs.provision_snapshot->>'callerPhone' as caller,
                 c.phone as contact_phone,
                 coalesce(vs.provision_snapshot->>'answeredNumber', vs.provision_snapshot->>'callerNumber') as answered
          from voice_sessions vs left join contacts c on c.id = vs.contact_id and c.organization_id = vs.organization_id
          where vs.id = ${call.voiceSessionId} and vs.organization_id = ${call.organizationId}`),
      );
      const s = rows[0];
      if (!s || !['pending', 'active'].includes(s.status) || !s.carrier_call_id || !s.provider || !s.answered) return refuse('call_not_live');

      // The person on the call: the one who rang (incoming) or the one we rang (outgoing).
      const caller = digitsOf(s.caller ?? s.contact_phone);
      // Neither the caller's number nor our own calling number: that would pass the call back to itself.
      if ((caller && caller === e164.slice(1)) || digitsOf(s.answered) === e164.slice(1)) return refuse('own_number');

      const at = now();
      const gate = await deps.gate.check(actor, { phone: e164, purpose: 'service', consentedAt: at, at });
      if (!gate.ok && gate.reason !== 'outside_calling_hours') return refuse('number_refused');

      // One at a time: the unique index on open hand-overs decides when two requests arrive together.
      const opened = await tenant((tx) =>
        tx.execute<{ id: string }>(sql`
          insert into call_handovers (organization_id, voice_session_id, mode, to_number)
          values (${call.organizationId}, ${call.voiceSessionId}, ${mode}, ${e164})
          on conflict (voice_session_id) where status in ('ringing', 'connected') do nothing
          returning id`),
      );
      if (opened.length === 0) return refuse('already_ringing');
      const id = opened[0]!.id;

      // ponytail: the line must honour ringSeconds itself; this only stops a line that never answers from holding the caller.
      const attempt = line
        .connect({ provider: s.provider, callId: s.carrier_call_id, from: `+${digitsOf(s.answered)}`, to: e164, ringSeconds: RING_SECONDS, introduce: mode === 'introduced' })
        .catch((): 'failed' => 'failed');
      const first = await Promise.race([
        attempt,
        new Promise<'waited'>((resolve) => setTimeout(() => resolve('waited'), deps.waitMs ?? (RING_SECONDS + 5) * 1000).unref()),
      ]);
      // The line may still connect after the wait: the row stays "ringing" (so no second number is rung) until it says.
      const waited = first === 'waited';
      let outcome: 'connected' | 'busy' | 'no_answer' | 'failed' = waited ? 'no_answer' : first;

      // The caller may have hung up while the phone rang: nobody is on the line, so it did not work.
      if (outcome === 'connected') {
        const cur = await tenant((tx) =>
          tx.execute<{ status: string }>(sql`select status from voice_sessions where id = ${call.voiceSessionId} and organization_id = ${call.organizationId}`),
        );
        if (!['pending', 'active'].includes(cur[0]?.status ?? '')) outcome = 'failed';
      }

      const close = (status: string) =>
        tenant((tx) =>
          tx.execute(sql`update call_handovers set status = ${status}, ended_at = now() where id = ${id} and organization_id = ${call.organizationId}`),
        );
      if (waited) {
        // One more wait for the line to say; a line that never does is closed as not answered, so the call is not stuck.
        const give = setTimeout(() => void close('no_answer').catch(() => {}), deps.waitMs ?? (RING_SECONDS + 5) * 1000);
        give.unref();
        void attempt
          .then(async (o) => {
            clearTimeout(give);
            await close(o);
            // It did connect after all: the team has no one to call back, so the "Needs a person" mark goes.
            if (o === 'connected') {
              await tenant((tx) =>
                tx.execute(sql`
                  update voice_sessions set results = results - 'systemResult'
                  where id = ${call.voiceSessionId} and organization_id = ${call.organizationId} and results->>'systemResult' = 'needs_person'`),
              );
            }
          })
          .catch(() => {});
      }
      await tenant(async (tx) => {
        if (!waited) {
          await tx.execute(sql`
          update call_handovers set status = ${outcome}, ended_at = now()
          where id = ${id} and organization_id = ${call.organizationId}`);
        }
        // A hand-over that did not happen leaves the call for the team (the "Needs a person" list).
        if (outcome !== 'connected') {
          await tx.execute(sql`
            update voice_sessions set results = coalesce(results, '{}'::jsonb) || '{"systemResult":"needs_person"}'::jsonb
            where id = ${call.voiceSessionId} and organization_id = ${call.organizationId}`);
        }
      });
      return outcome === 'connected' ? { ok: true } : { ok: false, reason: outcome, backWithAssistant: true };
    },
  };
}
