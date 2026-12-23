/**
 * Proving a company controls a phone number: we ring it from our own line and read out a 6 digit code twice.
 * The company types the code back. No SMS account is needed, and only a carrier that can speak a code is used
 * (Telephony.placeCodeCall). A proven number is what lets forwarded calls reach the company's receptionist, and
 * the first proof is what grants the sign-up minutes.
 *
 * The code is kept only as a keyed hash, lives 10 minutes and allows 5 tries. At most 3 calls a day go to one
 * number and 5 a day come from one workspace. India only; numbers a platform admin blocked are refused.
 */

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { sql, withoutTenantContext, withTenantContext, type Database } from '@platform/db';

import { gateRefusal } from '../integrations/call-gate.js';
import type { AuditService } from '../audit/audit.service.js';
import type { Env } from '../config.js';
import type { CreditsService } from '../credits/credits.service.js';
import { ApiError } from '../errors.js';
import type { CallGate } from '../contacts/types.js';
import { checkCode } from '../telephony/call-reference.js';
import type { Telephony } from '../telephony/phone-provider.js';
import { indianPhoneDigits } from './company-phone.js';

export const CODE_MINUTES = 10;
export const CODE_TRIES = 5;
export const CALLS_PER_NUMBER_DAY = 3;
export const CALLS_PER_WORKSPACE_DAY = 5;

export interface PhoneCheckState {
  /** The company's number and whether a call has proven it; null when none is set. */
  number: string | null;
  verified: boolean;
  /** A call was placed and its code can still be typed. */
  pending: { number: string; expiresAt: string; triesLeft: number } | null;
  /** A phone line that can read out a code is connected. */
  canCall: boolean;
}

export interface PhoneVerificationService {
  start(actor: { organizationId: string; userId: string }, phone: string): Promise<{ number: string; expiresAt: string }>;
  confirm(actor: { organizationId: string; userId: string }, code: string): Promise<{ number: string; verified: true }>;
  state(organizationId: string): Promise<PhoneCheckState>;
}

export interface PhoneVerificationDeps {
  database: Database;
  env: Pick<Env, 'BETTER_AUTH_SECRET' | 'VOICE_INTERNAL_TOKEN'>;
  /** The same gate every outgoing call passes: calling hours, the workspace's opt-outs, blocks. */
  gate: CallGate;
  telephony: Pick<Telephony, 'isConfigured' | 'canSpeakCode' | 'placeCodeCall'>;
  credits: Pick<CreditsService, 'grantSignup'>;
  audit: AuditService;
  logger?: { warn: (obj: object, msg: string) => void };
}

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
const plus = (digits: string) => `+${digits}`;
const masked = (digits: string) => `+${digits.slice(0, 2)}******${digits.slice(-2)}`;

export function createPhoneVerificationService(deps: PhoneVerificationDeps): PhoneVerificationService {
  const { database, telephony } = deps;
  const tenant = <T>(organizationId: string, fn: Parameters<typeof withTenantContext<T>>[2]) =>
    withTenantContext(database.db, { organizationId, userId: SYSTEM_USER }, fn);
  const hash = (id: string, code: string) => createHmac('sha256', deps.env.BETTER_AUTH_SECRET).update(`phone-check:${id}:${code}`).digest('hex');

  return {
    async start(actor, input) {
      const digits = indianPhoneDigits(input);
      if (!digits) {
        throw ApiError.validation([{ field: 'phone', message: 'Enter an Indian phone number, like 98765 43210 or +91 80 4123 4567.' }]);
      }
      if (!telephony.isConfigured()) {
        throw new ApiError('service_unavailable', 'No phone line is connected yet, so we can’t ring your number. Try again once calling is switched on.');
      }
      if (!telephony.canSpeakCode()) {
        throw new ApiError('service_unavailable', 'The connected phone line can’t read out a code yet, so we can’t check your number by a call.');
      }
      const stopped = await withoutTenantContext(database.db, (tx) =>
        tx.execute(sql`select 1 from organizations where id = ${actor.organizationId} and calls_blocked_at is not null`),
      );
      if (stopped.length > 0) throw ApiError.forbidden('Calls from your company are stopped. Contact support.');
      const claimed = await withoutTenantContext(database.db, (tx) =>
        tx.execute(sql`
          select 1 from organizations
          where company_phone = ${digits} and company_phone_verified_at is not null and id <> ${actor.organizationId}`),
      );
      if (claimed.length > 0) throw ApiError.conflict('That number is already set up for another company.');

      // ponytail: the person typing their own number is taken as agreeing to this one call; the gate still holds it to
      // the company's calling hours and the workspace's opt-out list; blocked numbers and opt-outs from any workspace are checked below.
      const now = new Date();
      const allowed = await deps.gate.check(actor, { phone: plus(digits), purpose: 'service', consentedAt: now, at: now });
      if (!allowed.ok) throw gateRefusal(allowed);

      const id = randomUUID();
      const code = checkCode(deps.env.VOICE_INTERNAL_TOKEN, id);
      const expiresAt = new Date(Date.now() + CODE_MINUTES * 60_000);
      await tenant(actor.organizationId, async (tx) => {
        // Counts and the new row are one step per workspace and per number, so parallel requests cannot squeeze under
        // a limit. Always the workspace lock first, then the number's, so two requests cannot wait on each other.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`phone-check-org:${actor.organizationId}`}))`);
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`phone-check:${digits}`}))`);
        const mine = await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from phone_verifications
          where organization_id = ${actor.organizationId} and created_at > now() - interval '1 day'`);
        if ((mine[0]?.n ?? 0) >= CALLS_PER_WORKSPACE_DAY) {
          throw new ApiError('rate_limited', `You’ve asked for ${CALLS_PER_WORKSPACE_DAY} check calls today. Try again tomorrow.`);
        }
        const number = await tx.execute<{ n: number }>(sql`select phone_verification_calls_today(${digits}) as n`);
        if ((number[0]?.n ?? 0) >= CALLS_PER_NUMBER_DAY) {
          throw new ApiError('rate_limited', `We’ve already called that number ${CALLS_PER_NUMBER_DAY} times today. Try again tomorrow.`);
        }
        // Only the newest code counts.
        await tx.execute(sql`
          update phone_verifications set closed_at = now()
          where organization_id = ${actor.organizationId} and verified_at is null and closed_at is null`);
        await tx.execute(sql`
          insert into phone_verifications (id, organization_id, phone, code_hash, expires_at, requested_by_user_id)
          values (${id}, ${actor.organizationId}, ${digits}, ${hash(id, code)}, ${expiresAt.toISOString()}::timestamptz, ${actor.userId})`);
      });

      // The gate sees only this workspace's opt-outs; a number any company's person asked us to stop ringing stays unrung.
      // After the count, so this refusal uses up one of the day's checks and can't be used to look numbers up.
      const refused = await withoutTenantContext(database.db, (tx) =>
        tx.execute<{ f: boolean }>(sql`
          select phone_opted_out_anywhere(${plus(digits)})
            or exists (select 1 from platform_blocked_numbers where phone = ${plus(digits)}) as f`),
      );
      if (refused[0]?.f) {
        await tenant(actor.organizationId, (tx) => tx.execute(sql`update phone_verifications set closed_at = now() where id = ${id}`));
        throw ApiError.validation([{ field: 'phone', message: 'We can’t call this number. Use a different one.' }]);
      }

      try {
        await telephony.placeCodeCall(plus(digits), code, id);
      } catch (err) {
        // No call went out: it must not use up the day's calls.
        await tenant(actor.organizationId, (tx) => tx.execute(sql`delete from phone_verifications where id = ${id}`)).catch(() => undefined);
        if (err instanceof ApiError) throw err;
        throw new ApiError('service_unavailable', 'We couldn’t place the call just now. Try again in a minute.');
      }
      await deps.audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'organization.phone_check_started',
        resourceType: 'organization',
        resourceId: actor.organizationId,
        metadata: { phone: masked(digits) },
      });
      return { number: plus(digits), expiresAt: expiresAt.toISOString() };
    },

    async confirm(actor, code) {
      // One locked step: parallel guesses queue on the row, and each is counted before it is compared, so the
      // tries limit holds however many requests arrive at once.
      const checked = await tenant(actor.organizationId, async (tx) => {
        const rows = await tx.execute<{ id: string; phone: string; code_hash: string; attempts: number; expired: boolean }>(sql`
          select id, phone, code_hash, attempts, expires_at <= now() as expired from phone_verifications
          where organization_id = ${actor.organizationId} and verified_at is null and closed_at is null
          order by created_at desc limit 1 for update`);
        const found = rows[0];
        if (!found) return { kind: 'none' as const };
        if (found.expired || found.attempts >= CODE_TRIES) {
          await tx.execute(sql`update phone_verifications set closed_at = now() where id = ${found.id}`);
          return { kind: 'none' as const };
        }
        const given = Buffer.from(hash(found.id, code));
        const stored = Buffer.from(found.code_hash);
        const right = given.length === stored.length && timingSafeEqual(given, stored);
        const used = found.attempts + 1;
        // A right code closes the row here, so a second parallel request with it finds nothing to use.
        await tx.execute(sql`
          update phone_verifications set attempts = ${used},
            closed_at = case when ${right} or ${used} >= ${CODE_TRIES} then now() else closed_at end
          where id = ${found.id}`);
        return right ? { kind: 'right' as const, row: found } : { kind: 'wrong' as const, left: CODE_TRIES - used };
      });
      if (checked.kind === 'none') throw ApiError.validation([{ field: 'code', message: 'There’s no code waiting. Ask for a new call.' }]);
      if (checked.kind === 'wrong') {
        const left = checked.left;
        throw ApiError.validation([
          {
            field: 'code',
            message: left > 0 ? `That code isn’t right. You have ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'That code isn’t right, and you’re out of tries. Ask for a new call.',
          },
        ]);
      }
      const row = checked.row;

      try {
        await withoutTenantContext(database.db, async (tx) => {
          const other = await tx.execute(sql`
            select 1 from organizations
            where company_phone = ${row.phone} and company_phone_verified_at is not null and id <> ${actor.organizationId}`);
          if (other.length > 0) throw ApiError.conflict('That number is already set up for another company.');
          // Proof beats a claim nobody checked: the other company's unproven entry is cleared.
          await tx.execute(sql`
            update organizations set company_phone = null, updated_at = now()
            where company_phone = ${row.phone} and id <> ${actor.organizationId}`);
          await tx.execute(sql`
            update organizations set company_phone = ${row.phone}, company_phone_verified_at = now(), updated_at = now()
            where id = ${actor.organizationId}`);
        });
      } catch (err) {
        // Two companies proving the same number at once: the unique index lets one in.
        if ((err as { code?: string }).code === '23505') throw ApiError.conflict('That number is already set up for another company.');
        throw err;
      }
      await tenant(actor.organizationId, (tx) =>
        tx.execute(sql`update phone_verifications set verified_at = now(), closed_at = now() where id = ${row.id}`),
      );
      await deps.audit.record({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        eventType: 'organization.phone_verified',
        resourceType: 'organization',
        resourceId: actor.organizationId,
        metadata: { phone: masked(row.phone) },
      });
      // The sign-up minutes arrive with the first proof. A failure here is retried by the next proof, never undoes this one.
      try {
        await deps.credits.grantSignup(actor.organizationId);
      } catch (err) {
        deps.logger?.warn({ err: (err as Error).message, organizationId: actor.organizationId }, 'phone_check.signup_minutes_not_granted');
      }
      return { number: plus(row.phone), verified: true };
    },

    async state(organizationId) {
      const org = await withoutTenantContext(database.db, (tx) =>
        tx.execute<{ company_phone: string | null; verified: boolean }>(sql`
          select company_phone, company_phone_verified_at is not null as verified from organizations where id = ${organizationId}`),
      );
      if (!org[0]) throw ApiError.notFound('Company');
      const pending = await tenant(organizationId, (tx) =>
        tx.execute<{ phone: string; expires_at: string; attempts: number }>(sql`
          select phone, expires_at::text, attempts from phone_verifications
          where organization_id = ${organizationId} and verified_at is null and closed_at is null
            and expires_at > now() and attempts < ${CODE_TRIES}
          order by created_at desc limit 1`),
      );
      const p = pending[0];
      return {
        number: org[0].company_phone ? plus(org[0].company_phone) : null,
        verified: org[0].verified,
        pending: p ? { number: plus(p.phone), expiresAt: new Date(p.expires_at).toISOString(), triesLeft: CODE_TRIES - p.attempts } : null,
        canCall: telephony.isConfigured() && telephony.canSpeakCode(),
      };
    },
  };
}
