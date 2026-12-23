/**
 * "Before you start" (H18): the checks run at Start, at a scheduled start and on Resume. Each failure names one thing in plain
 * words, with a link that fixes it. Start is off until every one passes.
 *
 * Hours and minutes are not reasons for leaving people out (BRD 4.4): hours open later, and the estimate shows the minutes. Here
 * minutes only have to cover a first call.
 */

import { sql } from '@platform/db';

import { balance } from '../credits/ledger.js';
import { DEFAULT_CALLING_WINDOW, hourLabel } from '../integrations/calling-hours.js';
import { neededDetails, previewSummary, type PreviewDeps } from './preview.js';
import type { CampaignRow, Tx } from './types.js';

export interface Check {
  code: string;
  ok: boolean;
  message: string;
  fix: { label: string; href: string } | null;
}

export interface ChecksResult {
  ok: boolean;
  checks: Check[];
}

/** What the server knows about the phone line: a live line, practice only, or neither. */
export type LineStatus = 'live' | 'practice' | 'none';

export interface ChecksEnvironment {
  /** Whether a calling line is connected (telephony.isConfigured()). Outside production, with no line, calls go to the practice line. */
  lineStatus?: () => LineStatus;
  creditsEnforced?: boolean;
  preview?: PreviewDeps;
}

let environment: ChecksEnvironment = {};

/** Set once at start-up by the controller; the runner's own calls of runChecks then see the same line. */
export function configureChecks(env: ChecksEnvironment): void {
  environment = env;
}

/** A live line, else the practice line outside production, else none (the fake line never takes a real customer's list). */
export function lineStatus(): LineStatus {
  if (environment.lineStatus) return environment.lineStatus();
  return process.env['NODE_ENV'] === 'production' ? 'none' : 'practice';
}

const PRACTICE_TEXT = 'Practice: no real phone rings.';

const ok = (code: string, message: string): Check => ({ code, ok: true, message, fix: null });
const fail = (code: string, message: string, label: string, href: string): Check => ({ code, ok: false, message, fix: { label, href } });

export async function runChecks(tx: Tx, campaign: CampaignRow, now: Date): Promise<ChecksResult> {
  const org = campaign.organizationId;
  const checks: Check[] = [];

  // The workspace may call at all (a platform admin can stop it).
  const org_ = (
    await tx.execute<{ blocked: boolean; start: number; end: number }>(sql`
      select calls_blocked_at is not null as blocked, calling_start_hour::int as start, calling_end_hour::int as "end" from organizations where id = ${org}`)
  )[0];
  checks.push(
    org_?.blocked
      ? fail('workspace', 'Calls from your company are stopped. Contact support to turn them back on.', 'Contact support', '/settings/billing')
      : ok('workspace', 'Calls from your company are on.'),
  );

  // Assistant: published, with its purpose chosen.
  const agent = campaign.agentId
    ? (
        await tx.execute<{ id: string; name: string; status: string; configuration: { callPurpose?: string | null } | null }>(sql`
          select a.id, a.name, a.status, v.configuration
          from agents a left join agent_versions v on v.id = a.current_version_id
          where a.id = ${campaign.agentId} and a.organization_id = ${org}`)
      )[0]
    : undefined;
  const assistantHref = campaign.agentId ? `/assistants/${campaign.agentId}` : '/assistants';
  if (!agent) checks.push(fail('assistant', 'Choose an assistant.', 'Choose an assistant', `/campaigns/${campaign.id}`));
  else if (agent.status === 'paused') checks.push(fail('assistant', `“${agent.name}” is paused. Turn it back on to use it.`, 'Open the assistant', assistantHref));
  else if (agent.status === 'archived') checks.push(fail('assistant', `“${agent.name}” was archived. Choose another assistant.`, 'Choose an assistant', `/campaigns/${campaign.id}`));
  else if (agent.status !== 'published' || !agent.configuration) checks.push(fail('assistant', `“${agent.name}” isn’t live yet. Make it live to use it.`, 'Open the assistant', assistantHref));
  else checks.push(ok('assistant', `“${agent.name}” is live.`));

  const purpose = agent?.configuration?.callPurpose;
  if (agent && agent.status === 'published') {
    checks.push(
      purpose
        ? ok('purpose', purpose === 'promotional' ? 'This assistant makes sales and marketing calls.' : 'This assistant makes service calls.')
        : fail('purpose', 'Say whether this assistant makes service calls or sales and marketing calls.', 'Open the assistant', assistantHref),
    );
  }
  // Closed until decision D-1: a promotional campaign can be built, never started.
  if (campaign.purpose === 'promotional' || purpose === 'promotional') {
    checks.push(fail('promotional', 'Sales and marketing calls are not available yet.', 'Choose another assistant', `/campaigns/${campaign.id}`));
  }

  // Calling line.
  const line = lineStatus();
  checks.push(
    line === 'live'
      ? ok('line', 'Real phone calls are on.')
      : line === 'practice'
        ? ok('line', PRACTICE_TEXT)
        : fail('line', 'Real phone calls are not switched on for you yet. Practice calls work now.', 'Ask us to switch on real calls', '/settings/calling'),
  );

  // Days and hours: inside the workspace's own hours (they narrow, never widen).
  const window = { startHour: org_?.start ?? DEFAULT_CALLING_WINDOW.startHour, endHour: org_?.end ?? DEFAULT_CALLING_WINDOW.endHour };
  const start = Math.max(window.startHour, campaign.startHour ?? window.startHour);
  const end = Math.min(window.endHour, campaign.endHour ?? window.endHour);
  checks.push(
    start < end && campaign.days.length > 0
      ? ok('hours', 'Days and hours are valid.')
      : fail('hours', `These hours don’t overlap your company’s calling hours (${hourLabel(window.startHour)} to ${hourLabel(window.endHour)} India time).`, 'Change the hours', `/campaigns/${campaign.id}`),
  );

  // People: stored ones once the campaign has them, else the preview of its lists.
  const stored = (
    await tx.execute<{ total: number; open: number }>(sql`
      select count(*)::int as total, (count(*) filter (where state in ('waiting', 'retry', 'calling')))::int as open
      from campaign_people where campaign_id = ${campaign.id} and organization_id = ${org}`)
  )[0]!;
  const lists = (
    await tx.execute<{ n: number }>(sql`select count(*)::int as n from campaign_lists where campaign_id = ${campaign.id} and not leave_out`)
  )[0]!.n;
  if (stored.total > 0 && campaign.state !== 'draft') {
    checks.push(
      stored.open > 0
        ? ok('people', `${stored.open} ${stored.open === 1 ? 'person is' : 'people are'} still to be called.`)
        : fail('people', 'Nobody is left to call.', 'Back to the campaign', `/campaigns/${campaign.id}`),
    );
  } else if (lists === 0) {
    checks.push(fail('people', 'Choose at least one list.', 'Choose a list', `/campaigns/${campaign.id}`));
  } else {
    const summary = await previewSummary(tx, campaign, now, environment.preview);
    checks.push(
      summary.willCall > 0
        ? ok('people', `${summary.willCall} of ${summary.people} will be called.`)
        : fail('people', 'No one in these lists can be called right now.', 'See why', `/campaigns/${campaign.id}`),
    );
  }

  // Details: every {{word}} the assistant says must come from a field people have or a detail of this campaign.
  if (agent?.configuration) {
    const needed = await neededDetails(tx, campaign);
    const defined = needed.length
      ? new Set(
          (await tx.execute<{ key: string }>(sql`select lower(key) as key from contact_fields where organization_id = ${org}`)).map((r) => r.key),
        )
      : new Set<string>();
    const nowhere = needed.filter((k) => !defined.has(k));
    checks.push(
      nowhere.length
        ? fail('details', `The assistant uses ${nowhere.map((k) => `“${k.replace(/_/g, ' ')}”`).join(', ')}, but nothing in Contacts or on this page has it. Add it as a field in Contacts, or fill it in here.`, 'Add a detail', `/campaigns/${campaign.id}`)
        : ok('details', 'The assistant has every detail it needs.'),
    );
  }

  // Minutes: enough for the first call.
  const enforced = environment.creditsEnforced ?? (process.env['CREDITS_ENFORCED'] ?? 'true') === 'true';
  if (enforced) {
    const left = await balance(tx, org, now);
    checks.push(
      left > 0
        ? ok('minutes', 'You have minutes for the first call.')
        : fail('minutes', `You have no minutes left. Add minutes, then ${campaign.state === 'paused' ? 'choose Resume' : 'start'}.`, 'Add minutes', '/settings/billing'),
    );
  }

  return { ok: checks.every((c) => c.ok), checks };
}
