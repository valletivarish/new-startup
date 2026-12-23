/** The Calls routes of apps/api/src/calls/calls-list*.ts, as the screens use them. */

import { call } from '@/lib/api';

export type ResultGroup = 'answered' | 'not_answered' | 'failed';

export interface CallLine {
  id: string;
  startedAt: string;
  endedAt: string | null;
  direction: 'in' | 'out';
  practice: boolean;
  /** Null: nobody (an unknown caller, or the person was deleted). Without permission the number is ••••1234. */
  who: { kind: 'candidate' | 'contact'; id: string; name: string; phone: string | null } | null;
  assistant: { id: string; name: string; version: number | null; kind: 'hiring' | 'reception' | 'assistant' };
  job: { id: string; title: string } | null;
  systemResult: { code: string; label: string; group: ResultGroup } | null;
  result: { code: string; label: string; group: ResultGroup | null; flag: 'callback_wanted' | 'follow_up' | null } | null;
  reason: string | null;
  reasonLabel: string | null;
  live: boolean;
  connectedSeconds: number;
  /** Null for a role that may not see what calls cost. */
  minutesCharged: number | null;
  milliMinutes: number | null;
  /** Null when the company has no plan price yet. */
  rupees: number | null;
  free: string | null;
  campaignId: string | null;
  /** On the Needs a person list now: asked for a person, or a callback wanted, and not yet reviewed. */
  needsPerson: boolean;
  review: CallReview | null;
}

/** What people marked on a call (PUT /calls/:id/review). The call's own result never changes. */
export interface CallReview {
  flagged: boolean;
  note: string | null;
  assignee: { id: string; name: string } | null;
  reviewedAt: string | null;
  reviewedBy: { id: string; name: string } | null;
}

export interface ReviewChange {
  flagged?: boolean;
  note?: string | null;
  assigneeUserId?: string | null;
  reviewed?: boolean;
}

/** Every result and reason the filter can offer (GET /calls/choices), the assistants' own results included. */
export interface CallChoices {
  results: { code: string; label: string; kind: 'system' | 'assistant'; group: ResultGroup | null; assistants: string[] }[];
  reasons: { code: string; label: string }[];
}

export interface CallDetail extends CallLine {
  summary: string | null;
  answers: Record<string, unknown>;
  actions: { name: string; status: string; at: string; ms?: number; outcome?: string; reason?: string; httpStatus?: number; arguments?: Record<string, unknown> }[];
  /** Where the answers came from, in the order used. */
  sources?: { documentId: string; document: string; page: number | null; at: string }[];
  /** Actions and calendar changes that ended "Not confirmed". */
  notConfirmed?: string[];
  /** Bookings made on the call (results.calendar), when the server sends them. */
  calendar?: { kind: 'booked' | 'moved' | 'cancelled'; when: string; practice: boolean; at: string }[];
  premium: boolean;
  hasTranscript: boolean;
}

export interface CallPage {
  items: CallLine[];
  total: number;
  nextCursor: string | null;
}

export interface UsageMonth {
  month: string;
  calls: number;
  seconds: number;
  minutesCharged: number | null;
  rupees: number | null;
  assistants: { assistantId: string; name: string; calls: number; seconds: number; minutesCharged: number | null; rupees: number | null }[];
}

export interface CallFilters {
  from?: string;
  to?: string;
  result?: string;
  assistantId?: string;
  direction?: 'in' | 'out';
  reason?: string;
  minSeconds?: string;
  maxSeconds?: string;
  minCost?: string;
  maxCost?: string;
  practice?: boolean;
  /** The time zone the days are cut in; left out for India. */
  tz?: string;
  campaignId?: string;
  needsPerson?: boolean;
  flagged?: boolean;
  assigneeId?: string;
  /** A word said on the call. Only for people who may read transcripts. */
  q?: string;
}

export const callsKey = ['calls'] as const;

/** The query string for the address bar and for GET /calls: the same words. */
export function callsQuery(f: CallFilters, extra: Record<string, string | undefined> = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (v === undefined || v === '' || v === false) continue;
    p.set(k, v === true ? '1' : String(v));
  }
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  const text = p.toString();
  return text ? `?${text}` : '';
}

/** The filters in an address. Unknown words are ignored. */
export function filtersFromSearch(search: string): CallFilters {
  const p = new URLSearchParams(search);
  const f: CallFilters = {};
  for (const k of ['from', 'to', 'tz', 'result', 'assistantId', 'campaignId', 'assigneeId', 'q', 'reason', 'minSeconds', 'maxSeconds', 'minCost', 'maxCost'] as const) {
    const v = p.get(k);
    if (v) f[k] = v;
  }
  const d = p.get('direction');
  if (d === 'in' || d === 'out') f.direction = d;
  for (const k of ['practice', 'needsPerson', 'flagged'] as const) if (['1', 'true'].includes(p.get(k) ?? '')) f[k] = true;
  return f;
}

export const listCalls = (f: CallFilters, cursor?: string) =>
  call<CallPage>(`/backend/calls${callsQuery(f, { cursor, limit: '50' })}`);
export const getCall = (id: string) => call<CallDetail>(`/backend/calls/${id}`);
export const getTranscript = (id: string) =>
  call<{ turns: { role: 'person' | 'assistant'; message: string; at?: number }[] }>(`/backend/calls/${id}/transcript`);
export const recordingUrl = (id: string) => `/backend/calls/${id}/recording`;
export const getUsage = (month: string) => call<UsageMonth>(`/backend/calls/usage?month=${month}`);
export const listAssistantNames = () => call<{ agents: { id: string; name: string }[] }>('/backend/agents');
export const getChoices = () => call<CallChoices>('/backend/calls/choices');
export const putReview = (id: string, change: ReviewChange) =>
  call<CallReview>(`/backend/calls/${id}/review`, { method: 'PUT', body: JSON.stringify(change) });
