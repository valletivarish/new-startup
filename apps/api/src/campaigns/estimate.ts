/**
 * Before Start: how many minutes and rupees a campaign may use (H17).
 *
 * With less than 20 connected calls of the workspace's own, nothing is known about answer rates or call lengths, so only the
 * highest figure is shown: people times the longest call. From 20 connected calls the range comes from the workspace's own
 * answer rate and the shorter and longer quarter of its connected calls (25th and 75th percentile). Calls nobody answers, and calls of 10 seconds or less,
 * are free, so extra tries add no minutes (ponytail: the estimate ignores calling hours and the minutes budget).
 */

import { sql } from '@platform/db';

import { DEFAULT_MAX_CALL_SECONDS } from '../credits/credits.service.js';
import { callsBase, rupeesPerMinute, SYSTEM_RESULTS } from '../calls/calls-list.js';
import { currentCatalog, ruleFor } from '../credits/catalog.js';
import { balance } from '../credits/ledger.js';
import { resolveVoice } from '../hiring/voice.js';
import { GOOGLE_STT_LANGUAGES } from '../providers/own-loop/call-language.js';
import { ELEVENLABS_VOICE_IDS } from '../providers/elevenlabs/voice-session.service.js';
import { neededDetails, previewQuery, previewSummary, type PreviewDeps } from './preview.js';
import type { CampaignRow, Tx } from './types.js';

/** How many connected calls the workspace needs before its own history is trusted (BRD 03 section 7, question 10). */
export const HISTORY_CALLS = 20;

export interface Estimate {
  people: number;
  minMinutes: number | null;
  maxMinutes: number;
  minRupees: number | null;
  maxRupees: number | null;
  hasHistory: boolean;
  minutesLeft: number;
  enoughMinutes: boolean;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export async function estimate(tx: Tx, campaign: CampaignRow, now: Date, deps?: PreviewDeps & { creditsEnforced?: boolean }): Promise<Estimate> {
  const org = campaign.organizationId;
  const people = (await previewSummary(tx, campaign, now, deps)).willCall;

  const limit = (await tx.execute<{ seconds: number | null }>(sql`select max_call_seconds as seconds from org_call_limits where organization_id = ${org}`))[0];
  const longestSeconds = limit?.seconds ?? DEFAULT_MAX_CALL_SECONDS;
  // A call is charged at the premium rate for an ElevenLabs voice (Anika, the default), or when the person's language is listened to
  // by Google (Malayalam, sttProviderFor). The language is the person's own, so the highest figure counts those people at the premium rate.
  const voice = (
    await tx.execute<{ voice: string | null; org_voice: string | null }>(sql`
      select v.configuration->'identity'->>'voice' as voice, o.default_voice_id as org_voice
      from organizations o
      left join agent_versions v on v.organization_id = o.id
        and v.id = coalesce(${campaign.agentVersionId}::uuid, (select a.current_version_id from agents a where a.id = ${campaign.agentId}::uuid and a.organization_id = o.id))
      where o.id = ${org}`)
  )[0];
  const premium = ruleFor(currentCatalog(), 'hiring')?.premiumBp ?? 10_000;
  const voicePremium = Boolean(ELEVENLABS_VOICE_IDS[resolveVoice(voice?.voice, voice?.org_voice)]);
  const listenerPremium = (
    await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from (${previewQuery(campaign, now, await neededDetails(tx, campaign), deps)}) q
      join contacts c on c.id = q.contact_id and c.organization_id = ${org}
      where q.reason is null and lower(left(btrim(coalesce(c.language, '')), 2)) in (${sql.join([...GOOGLE_STT_LANGUAGES].map((l) => sql`${l}`), sql`, `)})`)
  )[0]!.n;
  // The average rate over the people: all at premium with an ElevenLabs voice, otherwise only the Google-listened ones.
  const premiumBp = people === 0 ? 10_000 : 10_000 + ((voicePremium ? people : listenerPremium) / people) * (premium - 10_000);
  const maxMinutes = round1((people * longestSeconds * premiumBp) / 10_000 / 60);

  // The same counting as Calls and Reports: an answered call is one whose system result is in the answered group.
  const answered = sql.join(Object.entries(SYSTEM_RESULTS).filter(([, v]) => v.group === 'answered').map(([code]) => sql`${code}`), sql`, `);
  const connected = sql`c.system_result in (${answered})`;
  const h = (
    await tx.execute<{ dialled: number; connected: number; p25: number | null; p75: number | null }>(sql`
      select count(*)::int as dialled, (count(*) filter (where ${connected}))::int as connected,
             (percentile_cont(0.25) within group (order by c.duration_seconds) filter (where ${connected}))::float8 as p25,
             (percentile_cont(0.75) within group (order by c.duration_seconds) filter (where ${connected}))::float8 as p75
      from (${callsBase(org)}) c
      where c.direction = 'out' and not c.practice and c.system_result is not null`)
  )[0]!;
  const hasHistory = h.connected >= HISTORY_CALLS && h.dialled > 0 && h.p25 != null && h.p75 != null;
  const answerRate = hasHistory ? h.connected / h.dialled : 0;
  const minMinutes = hasHistory ? round1((people * answerRate * h.p25! * premiumBp) / 10_000 / 60) : null;
  // With history the top of the range is the same shape from the longer calls, never above the ceiling.
  const topMinutes = hasHistory ? Math.min(maxMinutes, round1((people * answerRate * h.p75! * premiumBp) / 10_000 / 60)) : maxMinutes;

  const rate = await rupeesPerMinute(tx, org);
  const rupees = (m: number | null) => (m == null || rate == null ? null : Math.round(m * rate * 100) / 100);

  const enforced = deps?.creditsEnforced ?? (process.env['CREDITS_ENFORCED'] ?? 'true') === 'true';
  const minutesLeft = round1((await balance(tx, org, now)) / 1000);
  return {
    people,
    minMinutes,
    maxMinutes: topMinutes,
    minRupees: rupees(minMinutes),
    maxRupees: rupees(topMinutes),
    hasHistory,
    minutesLeft,
    enoughMinutes: !enforced || minutesLeft >= (minMinutes ?? topMinutes),
  };
}
