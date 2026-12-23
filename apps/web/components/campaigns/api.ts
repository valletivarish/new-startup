/**
 * The campaign routes (apps/api/src/campaigns) as the screens use them. Where docs/platform/build-r3.md differs, the code wins:
 * every move answers `{ already, campaign }`, a duplicate or a save answers the campaign itself, and people carry `reasonLabel`.
 */

import { call, ApiClientError } from '@/lib/api';

export type CampaignState = 'draft' | 'scheduled' | 'running' | 'paused' | 'finished' | 'cancelled';

/** The names the server uses for settings and buttons. The screens show exactly the ones it lists. */
export type Setting =
  | 'name' | 'agentId' | 'listIds' | 'leaveOutListIds' | 'details' | 'startsAt' | 'endsAt' | 'days' | 'startHour' | 'endHour'
  | 'callsAtOnce' | 'callsPerDay' | 'extraTries' | 'budgetMinutes' | 'callingNumberId';
export type Action =
  | 'preview' | 'start' | 'schedule' | 'unschedule' | 'pause' | 'resume' | 'cancel' | 'retry' | 'duplicate' | 'delete' | 'download'
  | 'useLatestVersion' | 'edit';

export interface Counts {
  people: number;
  waiting: number;
  calling: number;
  retry: number;
  done: number;
  noConnect: number;
  skipped: number;
}

export interface ListRef {
  id: string;
  name: string;
  count: number;
}

export interface Campaign {
  id: string;
  name: string;
  state: CampaignState;
  pauseReason: string | null;
  pauseText: string | null;
  revision: number;
  assistant: { id: string; name: string; versionNumber: number | null; latestVersionNumber: number | null; status: string } | null;
  purpose: string;
  lists: ListRef[];
  leaveOut: ListRef[];
  details: Record<string, string>;
  startsAt: string | null;
  endsAt: string | null;
  /** 0 Sunday to 6 Saturday. */
  days: number[];
  startHour: number | null;
  endHour: number | null;
  callsAtOnce: number;
  callsPerDay: number | null;
  extraTries: number;
  budgetMinutes: number | null;
  callingNumber: { id: string; number: string } | null;
  practice: boolean;
  createdAt: string;
  createdByName: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  counts: Counts;
  percentDone: number;
  /** Null for a role that may not see minutes. */
  minutesUsed: number | null;
  nextCallAt: string | null;
  waitingText: string | null;
  minutesLeftEstimate: number | null;
  limitedByWorkspace: number | null;
  editable: Setting[];
  actions: Action[];
}

/** What the settings form sends. Only what changed. */
export type Settings = Partial<{
  name: string;
  agentId: string;
  listIds: string[];
  leaveOutListIds: string[];
  details: Record<string, string>;
  startsAt: string | null;
  endsAt: string | null;
  days: number[];
  startHour: number | null;
  endHour: number | null;
  callsAtOnce: number;
  callsPerDay: number | null;
  extraTries: number;
  budgetMinutes: number | null;
  callingNumberId: string | null;
}>;

export interface Paged<T> {
  items: T[];
  total: number;
  nextCursor: string | null;
}

export interface Preview {
  at: string;
  people: number;
  willCall: number;
  reasons: { code: string; label: string; count: number }[];
}
export interface PreviewPerson {
  contactId: string;
  name: string | null;
  phone: string | null;
  reason: string | null;
  reasonLabel: string;
}
export interface Check {
  code: string;
  ok: boolean;
  message: string;
  fix: { label: string; href: string } | null;
}
export interface Estimate {
  people: number;
  minMinutes: number | null;
  maxMinutes: number | null;
  minRupees: number | null;
  maxRupees: number | null;
  hasHistory: boolean;
  minutesLeft: number | null;
  enoughMinutes: boolean;
}
export interface PersonRow {
  contactId: string | null;
  name: string | null;
  phone: string | null;
  state: 'waiting' | 'calling' | 'retry' | 'done' | 'no_connect' | 'skipped';
  reason: string | null;
  reasonLabel: string;
  tries: number;
  nextAt: string | null;
  lastCallId: string | null;
  lastResult: string | null;
  lastSummary?: string | null;
}
export interface HistoryLine {
  at: string;
  who: string;
  event: string;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  reason: string | null;
}

/** What every move answers. `already` means the campaign was in that state: nothing changed, and that is fine. */
export interface Moved {
  already: boolean;
  campaign: Campaign;
}

export const campaignKey = (id: string) => ['campaign', id] as const;
const path = (id: string, rest = '') => `/backend/campaigns/${id}${rest}`;
const post = (body: unknown = {}) => ({ method: 'POST', body: JSON.stringify(body) }) as const;
const query = (o: Record<string, string | number | null | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const text = q.toString();
  return text ? `?${text}` : '';
};

export const listCampaigns = (o: { state?: CampaignState; cursor?: string | null; limit?: number } = {}) =>
  call<Paged<Campaign>>(`/backend/campaigns${query({ state: o.state, cursor: o.cursor, limit: o.limit ?? 50 })}`);
export const getCampaign = (id: string) => call<Campaign>(path(id));
export const createCampaign = (input: { name: string; agentId: string; listIds: string[] }) =>
  call<Campaign>('/backend/campaigns', post(input));
export const saveSettings = (id: string, revision: number, change: Settings) =>
  call<Campaign>(path(id), { method: 'PATCH', body: JSON.stringify({ revision, ...change }) });
export const deleteCampaign = (id: string) => call<null>(path(id), { method: 'DELETE' });
export const duplicateCampaign = (id: string) => call<Campaign>(path(id, '/duplicate'), post());

export const getPreview = (id: string) => call<Preview>(path(id, '/preview'));
export const previewPeople = (id: string, o: { reason: string; cursor?: string | null }) =>
  call<Paged<PreviewPerson>>(path(id, `/preview/people${query({ reason: o.reason, cursor: o.cursor, limit: 50 })}`));
export const previewFile = (id: string, reason: string) => ({ href: path(id, `/preview/people.csv${query({ reason })}`), fileName: 'campaign-people.csv' });
export const getChecks = (id: string) => call<{ ok: boolean; checks: Check[] }>(path(id, '/checks'));
export const getEstimate = (id: string) => call<Estimate>(path(id, '/estimate'));

export const start = (id: string, revision: number, willCall: number, at?: string) =>
  call<Moved>(path(id, '/start'), post({ revision, willCall, ...(at ? { at } : {}) }));
export const move = (id: string, action: 'unschedule' | 'pause' | 'cancel', revision: number) =>
  call<Moved>(path(id, `/${action}`), post({ revision }));
export const resume = (id: string, revision: number, useLatestVersion: boolean) =>
  call<Moved>(path(id, '/resume'), post({ revision, ...(useLatestVersion ? { useLatestVersion: true } : {}) }));
export const retry = (id: string, revision: number, reasons: string[]) =>
  call<Moved & { people: number }>(path(id, '/retry'), post({ revision, reasons }));

/** How many people ended with each reason (didn't connect, or left out). */
export const peopleReasons = (id: string) => call<{ items: { state: 'no_connect' | 'skipped'; reason: string; count: number }[] }>(path(id, '/people/reasons'));
export const listPeople = (id: string, o: { state?: string; reason?: string; cursor?: string | null; limit?: number }) =>
  call<Paged<PersonRow>>(path(id, `/people${query({ state: o.state, reason: o.reason, cursor: o.cursor, limit: o.limit ?? 50 })}`));
export const getHistory = (id: string) => call<{ items: HistoryLine[] }>(path(id, '/history'));

export const isStale = (e: unknown): e is ApiClientError => e instanceof ApiClientError && e.code === 'stale_revision';
export const isCountChanged = (e: unknown): e is ApiClientError => e instanceof ApiClientError && e.code === 'count_changed';
