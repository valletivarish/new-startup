/**
 * The assistant routes (apps/api/src/agents, calls/practice, calls-list). Where a route differs from
 * docs/platform/build-r2.md the code wins: the list also returns `updatedAt`, the detail also
 * returns `publishedByName`, the starting points carry `sharedSettings` and the answer has `defaultVoice`.
 */

import { call, ApiClientError } from '@/lib/api';
import { messageText, plainServerText, toUserMessage } from '@/lib/errors';
import type { VoicePersona, VoiceStyle } from '@/lib/voices';

export type CallKind = 'service' | 'promotional';

export interface AssistantField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'yes_no' | 'date' | 'choice' | 'rating';
  options: string[];
  ask: boolean;
  required: boolean;
}

export interface AssistantOutcome {
  code: string;
  label: string;
  when: string;
  flag: 'callback_wanted' | 'follow_up' | null;
}

/** The parts of a stored configuration this screen edits. Everything else is carried back as it came. */
export interface AssistantConfig {
  identity: {
    displayName: string;
    persona: string;
    languages: string[];
    primaryLanguage: string;
    voice: VoicePersona | null;
    [key: string]: unknown;
  };
  purpose: string;
  conversation: {
    greeting: string;
    closing: string;
    instructions: string;
    style: VoiceStyle;
    pace: 'slower' | 'normal' | 'faster';
    formality: 'friendly' | 'formal';
    maxCallSeconds: number | null;
    [key: string]: unknown;
  };
  callPurpose: CallKind | null;
  startingPoint: string | null;
  direction: 'outgoing' | 'incoming';
  affectsAPerson: boolean | null;
  fields: AssistantField[];
  outcomes: AssistantOutcome[];
  /** The code of the result that counts as a success, or null. */
  goalOutcome?: string | null;
  fallback: 'take_message' | 'offer_callback' | 'pass_to_person';
  /** Who a call is passed to, with `fallback: 'pass_to_person'`. */
  handover?: { number: string; mode: 'straight' | 'introduced' } | null;
  /** The company's calendar this assistant books into, or null. */
  calendar?: { enabled: true; meetingMinutes: number; noticeHours: number; title: string } | null;
  /** Up to 10 ids of the company's actions. */
  actions?: string[];
  [key: string]: unknown;
}

export interface StartingPoint {
  key: string;
  version: number;
  name: string;
  summary: string;
  direction: 'outgoing' | 'incoming';
  callable: boolean;
  notCallableReason: string | null;
  affectsAPerson: boolean;
  contactFields: { key: string; label: string; type: string }[];
  sharedSettings: 'receptionist' | null;
  /** What the starting point needs before it can be published. */
  needs?: ('documents' | 'calendar')[];
  configuration: AssistantConfig;
}

export interface StartingPoints {
  startingPoints: StartingPoint[];
  defaultVoice: { key: VoicePersona; name: string; minutesPerMinute: number };
  /** Passing a call to a person works on this server. */
  handoverAvailable?: boolean;
}

export interface AssistantRow {
  id: string;
  name: string;
  status: 'draft' | 'published' | 'paused' | 'archived';
  currentVersion: number | null;
  startingPoint: string | null;
  direction: 'outgoing' | 'incoming';
  hasUnpublishedChanges: boolean;
  publishedVersion: number | null;
  /** Fields of a person the published words use, by key. */
  usesFields?: string[];
  lastCallAt: string | null;
  callsLast7Days: number;
  createdAt: string;
  updatedAt: string;
}

export interface AssistantDetail extends AssistantRow {
  draft: {
    versionId: string;
    number: number;
    revision: number;
    configuration: AssistantConfig;
    updatedAt: string;
    updatedByName: string | null;
  } | null;
  published: {
    versionId: string;
    number: number;
    configuration: AssistantConfig;
    publishedAt: string | null;
    publishedByName: string | null;
  } | null;
}

export interface VersionRow {
  id: string;
  version: number;
  status: string;
  configuration: AssistantConfig;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  restoredFromVersion: number | null;
  createdByName: string | null;
  updatedByName: string | null;
  publishedByName: string | null;
}

export interface PublishProblem {
  code: string;
  field: string;
  message: string;
}

export interface PracticeStatus {
  freeSecondsLeft: number;
  paidSecondsLeft: number;
  canPractise: boolean;
  reason: string | null;
}

const base = (id: string) => `/backend/agents/${id}`;
const post = (body: unknown = {}) => ({ method: 'POST', body: JSON.stringify(body) }) as const;

export const listStartingPoints = () => call<StartingPoints>('/backend/agents/starting-points');
export const listAssistants = (archived: boolean) =>
  call<{ agents: AssistantRow[] }>(`/backend/agents${archived ? '?archived=1' : ''}`);
export const createAssistant = (input: { name: string; startingPoint: string; affectsAPerson: boolean }) =>
  call<AssistantDetail>('/backend/agents', post(input));
export const getAssistant = (id: string) => call<AssistantDetail>(base(id));
export const saveDraft = (id: string, configuration: AssistantConfig, revision: number | null) =>
  call<{ versionId: string; revision: number }>(`${base(id)}/draft`, {
    method: 'PUT',
    body: JSON.stringify({ configuration, revision }),
  });
export const publishCheck = (id: string) => call<{ ok: boolean; problems: PublishProblem[] }>(`${base(id)}/publish-check`);
export const publishDraft = (id: string, revision: number) =>
  call<{ versionId: string; number: number }>(`${base(id)}/publish-draft`, post({ revision }));
export const restoreVersion = (id: string, versionId: string) =>
  call<{ versionId: string; number: number; restoredFrom: number }>(`${base(id)}/versions/${versionId}/restore`, post());
export const duplicateAssistant = (id: string) => call<AssistantDetail>(`${base(id)}/duplicate`, post());
export const listVersions = (id: string) => call<{ versions: VersionRow[] }>(`${base(id)}/versions`);
export const changeState = (id: string, action: 'pause' | 'publish' | 'archive') =>
  call<{ status: string }>(`${base(id)}/${action}`, post());
export const practiceStatus = (id: string) => call<PracticeStatus>(`${base(id)}/practice`);
export const chat = (id: string, messages: { role: 'person' | 'assistant'; text: string }[]) =>
  call<{ reply: string; ended: boolean }>(`${base(id)}/chat`, post({ messages }));
export const startPracticeCall = (id: string, version: 'draft' | 'published') =>
  call<{ voiceSessionId: string; callId: string; streamUrl: string }>(`${base(id)}/test-calls`, post({ version }));
export const requestCall = (id: string, contactId: string) =>
  call<{ id: string; status: 'queued' | 'scheduled'; notBefore: string | null }>(`${base(id)}/calls`, post({ contactId }));

// Calls (04): what this assistant's Results and People tabs read.
export interface CallLine {
  id: string;
  startedAt: string;
  direction: 'in' | 'out';
  practice: boolean;
  who: { kind: 'candidate' | 'contact'; id: string; name: string; phone: string | null } | null;
  result: { code: string; label: string; group: string | null; flag: 'callback_wanted' | 'follow_up' | null } | null;
  live: boolean;
  connectedSeconds: number;
  minutesCharged: number | null;
}
export interface CallDetail extends CallLine {
  summary: string | null;
  answers: Record<string, unknown>;
  actions: { name: string; status: string; at: string; outcome?: string; reason?: string }[];
  premium: boolean;
  hasTranscript: boolean;
  assistant: { id: string; name: string; version: number | null };
}
export const listCalls = (assistantId: string, opts: { practice?: boolean; cursor?: string | null; limit?: number } = {}) => {
  const q = new URLSearchParams({ assistantId });
  if (opts.practice) q.set('practice', 'true');
  if (opts.cursor) q.set('cursor', opts.cursor);
  q.set('limit', String(opts.limit ?? 50));
  return call<{ items: CallLine[]; total: number; nextCursor: string | null }>(`/backend/calls?${q}`);
};
export const getCall = (id: string) => call<CallDetail>(`/backend/calls/${id}`);
export const getCallTranscript = (id: string) =>
  call<{ turns: { role: 'person' | 'assistant'; message: string; at?: number }[] }>(`/backend/calls/${id}/transcript`);

// People (G): who it can call.
export interface Person {
  id: string;
  name: string;
  phone: string;
  phoneMasked: boolean;
  fields: Record<string, unknown>;
  callable: boolean;
  phoneNote: string | null;
  blocked: boolean;
  consent: { service: { state: 'given' | 'withdrawn' | 'none'; at: string | null }; promotional: { state: string; at: string | null } };
}
export const searchPeople = (q: string) =>
  call<{ items: Person[]; total: number }>(`/backend/contacts?${new URLSearchParams({ q, limit: '8' })}`);
export const recordConsent = (contactId: string, input: { purpose: CallKind; granted: boolean; wording: string }) =>
  call(`/backend/contacts/${contactId}/consent`, post(input));

export const callLimits = () => call<{ longestCallSeconds: number }>('/backend/organization/call-limits');

/** A failure in words a person can act on. The server's own plain sentence wins ("Your plan allows 5 assistants..."). */
export function sayOf(error: unknown, context: string): string {
  if (error instanceof ApiClientError && ((error.status >= 400 && error.status < 500 && error.status !== 401) || error.status === 503)) {
    const own = plainServerText(error.serverMessage);
    if (own) return own;
  }
  return messageText(toUserMessage(error, context));
}

export const isStale = (error: unknown): error is ApiClientError => error instanceof ApiClientError && error.code === 'stale_revision';

// What an assistant answers from (apps/api/src/agents): the list of document sets, in order. Saved at once, not with the draft.
export interface AssistantSource {
  id: string;
  name: string;
  type: string;
  readyDocs: number;
  pendingDocs: number;
  failedDocs: number;
  documentCount: number;
  totalBytes: number;
}
export const assistantSourcesKey = (id: string) => ['assistant-sources', id] as const;
export const listAssistantSources = (id: string) => call<{ sources: AssistantSource[] }>(`${base(id)}/knowledge`);
export const setAssistantSources = (id: string, sourceIds: string[]) =>
  call<{ sources: AssistantSource[] }>(`${base(id)}/knowledge`, { method: 'PUT', body: JSON.stringify({ sourceIds }) });
export const listDocumentSets = () => call<{ sources: { id: string; name: string; type: string; status: string; documentCount: number }[] }>('/backend/knowledge/sources');
