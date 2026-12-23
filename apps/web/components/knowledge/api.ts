/** The document routes added in R4 (apps/api/src/knowledge). The older ones stay in lib/api.ts. */

import { call } from '@/lib/api';

const base = '/backend/knowledge';
const json = (body: unknown): RequestInit => ({ body: JSON.stringify(body) });

export interface Passage {
  document: string;
  documentId: string;
  page: number | null;
  /** 0 to 1. */
  score: number;
  kind: 'document' | 'qa';
  text: string;
}

export const askDocuments = (input: { question: string; agentId?: string; sourceId?: string }) =>
  call<{ passages: Passage[]; message: string | null }>(`${base}/ask`, { method: 'POST', ...json(input) });

export interface WebsiteState {
  sourceId: string;
  url: string;
  scope: 'page' | 'site';
  refresh: 'manual' | 'daily' | 'weekly';
  status: 'pending' | 'reading' | 'ready' | 'failed';
  failureReason: string | null;
  pagesRead: number;
  skipped: { url: string; reason: string }[];
  lastReadAt: string | null;
  nextReadAt: string | null;
}
export type Refresh = WebsiteState['refresh'];

export const addWebsite = (input: { name: string; url: string; scope: 'page' | 'site'; refresh: Refresh }) =>
  call<{ id: string }>(`${base}/websites`, { method: 'POST', ...json(input) });
export const getWebsite = (sourceId: string) => call<WebsiteState>(`${base}/websites/${sourceId}`);
export const setWebsiteRefresh = (sourceId: string, refresh: Refresh) =>
  call<{ updated: true }>(`${base}/websites/${sourceId}`, { method: 'PATCH', ...json({ refresh }) });
export const refreshWebsite = (sourceId: string) =>
  call<{ started: true }>(`${base}/websites/${sourceId}/refresh`, { method: 'POST', body: '{}' });

export interface QuestionRow {
  id: string;
  question: string;
  answer: string;
}
export const createQuestionSet = (name: string) =>
  call<{ id: string }>(`${base}/sources`, { method: 'POST', ...json({ name, type: 'faq' }) });
export const listQuestions = (sourceId: string) => call<{ questions: QuestionRow[] }>(`${base}/sources/${sourceId}/questions`);
export const addQuestion = (sourceId: string, input: { question: string; answer: string }) =>
  call<{ id: string }>(`${base}/sources/${sourceId}/questions`, { method: 'POST', ...json(input) });
export const editQuestion = (id: string, input: { question?: string; answer?: string }) =>
  call<{ updated: true }>(`${base}/questions/${id}`, { method: 'PATCH', ...json(input) });
export const removeQuestion = (id: string) => call<{ deleted: true }>(`${base}/questions/${id}`, { method: 'DELETE' });

export const renameDocument = (id: string, name: string) =>
  call<{ updated: true }>(`${base}/documents/${id}`, { method: 'PATCH', ...json({ name }) });
export const replaceDocument = (id: string, input: { name: string; contentType: string; content: string; contentEncoding?: 'utf8' | 'base64' }) =>
  call<{ version: number; unchanged: boolean }>(`${base}/documents/${id}/replace`, { method: 'POST', ...json(input) });

export type Change = 'added' | 'replaced' | 'restored' | 'refreshed' | 'edited' | 'reread';
export interface VersionRow {
  version: number;
  name: string;
  byteSize: number;
  change: Change;
  restoredFrom: number | null;
  createdAt: string;
  live: boolean;
}
export const listVersions = (id: string) => call<{ versions: VersionRow[] }>(`${base}/documents/${id}/versions`);
export const restoreVersion = (id: string, version: number) =>
  call<{ version: number }>(`${base}/documents/${id}/versions/${version}/restore`, { method: 'POST', body: '{}' });
