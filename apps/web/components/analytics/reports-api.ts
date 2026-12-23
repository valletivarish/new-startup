/** The Reports routes of apps/api/src/reports/reports.controller.ts, as the screens use them. */

import { call } from '@/lib/api';

/** The numbers of GET /reports/calls. Cost fields are null for a role that may not see cost: show nothing, never 0. */
export interface CallNumbers {
  calls: number;
  incoming: number;
  dialled: number;
  answered: number;
  answerRate: number | null;
  noAnswer: number;
  busy: number;
  voicemail: number;
  failed: number;
  completed: number;
  completionRate: number | null;
  answeredCalls: number;
  averageSeconds: number | null;
  medianSeconds: number | null;
  shortestSeconds: number | null;
  longestSeconds: number | null;
  lengthSpread: { label: string; count: number }[];
  results: { code: string; label: string; count: number; minutesCharged: number | null }[];
  goal: { code: string; label: string; count: number; rate: number | null } | null;
  minutesCharged: number | null;
  rupees: number | null;
  byDay: { day: string; dialled: number; answered: number; incoming: number }[];
}

export interface AssistantReportLine extends CallNumbers {
  assistant: { id: string; name: string; status: string };
}

export interface VersionNumbers extends CallNumbers {
  version: number;
  status: string;
}

export interface VersionsReport {
  assistant: { id: string; name: string };
  a: VersionNumbers;
  b: VersionNumbers;
  total: CallNumbers;
}

/** What a campaign's own page counts (apps/api/src/campaigns/campaigns.service.ts report). */
export interface CampaignReport extends CallNumbers {
  campaignId: string;
  people: { people: number; waiting: number; calling: number; retry: number; done: number; noConnect: number; skipped: number };
  minutesUsed: number | null;
}

/** The filter of Reports, as it is in the address and in the requests. */
export interface ReportFilter {
  from?: string;
  to?: string;
  tz?: string;
  assistantId?: string;
  campaignId?: string;
  /** '1': count practice calls too. */
  practice?: string;
}

export const reportsKey = ['reports'] as const;

export function reportQuery(f: ReportFilter, extra: Record<string, string | undefined> = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...extra })) if (v) p.set(k, v);
  const text = p.toString();
  return text ? `?${text}` : '';
}

export const getCallReport = (f: ReportFilter) => call<CallNumbers>(`/backend/reports/calls${reportQuery(f)}`);
export const getAssistantReport = (f: ReportFilter) => call<{ items: AssistantReportLine[] }>(`/backend/reports/assistants${reportQuery(f)}`);
export const getVersionsReport = (assistantId: string, a: number, b: number, f: ReportFilter) =>
  call<VersionsReport>(`/backend/reports/assistants/${assistantId}/versions${reportQuery(f, { a: String(a), b: String(b) })}`);
export const callsCsvUrl = (f: ReportFilter) => `/backend/reports/calls.csv${reportQuery(f)}`;
export const getCampaignReport = (id: string) => call<CampaignReport>(`/backend/campaigns/${id}/report`);
