/**
 * Contacts: the routes of apps/api/src/contacts/** as the screens use them. Where a route differs from
 * docs/platform/build-r2.md the code wins (the import's confirm also takes `wording`, the people list
 * also filters by `outcome`).
 */

import { call } from '@/lib/api';

export interface Paged<T> {
  items: T[];
  total: number;
  nextCursor: string | null;
}

export type ConsentState = { state: 'given' | 'withdrawn' | 'none'; at: string | null };

export interface Contact {
  id: string;
  name: string;
  /** Masked (••••1234) without permission to see numbers. */
  phone: string;
  phoneMasked: boolean;
  email: string | null;
  language: string | null;
  timeZone: string | null;
  tags: string[];
  fields: Record<string, unknown>;
  source: string;
  callable: boolean;
  phoneNote: string | null;
  consent: { service: ConsentState; promotional: ConsentState };
  blocked: boolean;
  lastCall: { outcome: string | null; at: string } | null;
  lists: { id: string; name: string }[];
  createdAt: string;
  updatedAt: string;
}

export type FieldType = 'text' | 'number' | 'date' | 'boolean' | 'choice';
export interface ContactField {
  id: string;
  key: string;
  label: string;
  type: FieldType;
  options: string[];
}
export interface ContactList {
  id: string;
  name: string;
  count: number;
}

/** What the list can be narrowed by. Every part must match. */
export interface ContactFilter {
  q?: string;
  tag?: string;
  listId?: string;
  fields?: Record<string, string>;
  outcome?: string;
  consent?: 'given' | 'withdrawn' | 'none';
  blocked?: boolean;
}
export interface ContactView {
  id: string;
  name: string;
  filter: ContactFilter;
}

export type TimelineItem =
  | {
      type: 'call';
      at: string;
      callId: string;
      status: string;
      outcome: string | null;
      seconds: number | null;
      failureReason: string | null;
      practice: boolean;
      direction: 'incoming' | 'outgoing';
      assistantId: string | null;
      assistantName: string | null;
      jobId: string | null;
      jobTitle: string | null;
      hasTranscript?: true;
      hasRecording?: true;
    }
  | { type: 'consent'; at: string; id: string; purpose: string; granted: boolean; source: string; wording: string | null; byName: string | null }
  | { type: 'do_not_call'; at: string; id: string; source: string; note: string | null; callId: string | null }
  | { type: 'call_request'; at: string; id: string; status: string; reason: string | null; purpose: string; notBefore: string | null; waiting: boolean }
  | { type: 'list_added'; at: string; listId: string; listName: string }
  | { type: 'do_not_call_removed'; at: string; id: string; byName: string | null };

export interface PersonInput {
  name?: string;
  phone?: string;
  email?: string | null;
  language?: string | null;
  timeZone?: string | null;
  tags?: string[];
  fields?: Record<string, string | number | boolean | null>;
}

export const contactsKey = ['contacts'] as const;

/** The query string of GET /contacts: an own field is `field.<key>=value`. */
export function contactQuery(filter: ContactFilter, extra: Record<string, string | number | undefined> = {}): string {
  const p = new URLSearchParams();
  if (filter.q) p.set('q', filter.q);
  if (filter.tag) p.set('tag', filter.tag);
  if (filter.listId) p.set('listId', filter.listId);
  if (filter.outcome) p.set('outcome', filter.outcome);
  if (filter.consent) p.set('consent', filter.consent);
  if (filter.blocked !== undefined) p.set('blocked', filter.blocked ? '1' : '0');
  for (const [key, value] of Object.entries(filter.fields ?? {})) p.set(`field.${key}`, value);
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) p.set(k, String(v));
  const text = p.toString();
  return text ? `?${text}` : '';
}

const json = (body: unknown): RequestInit => ({ body: JSON.stringify(body) });

export const listContacts = (filter: ContactFilter, cursor?: string) =>
  call<Paged<Contact>>(`/backend/contacts${contactQuery(filter, { cursor, limit: 50 })}`);
export const listChoices = () => call<{ tags: string[]; results: string[] }>('/backend/contacts/choices');
export const getContact = (id: string) => call<Contact>(`/backend/contacts/${id}`);
export const getTimeline = (id: string) => call<{ items: TimelineItem[] }>(`/backend/contacts/${id}/timeline`);
export const addContact = (input: PersonInput & { phone: string }) =>
  call<Contact & { created: boolean }>('/backend/contacts', { method: 'POST', ...json(input) });
export const updateContact = (id: string, input: PersonInput) =>
  call<Contact>(`/backend/contacts/${id}`, { method: 'PATCH', ...json(input) });
export const deleteContact = (id: string) => call<{ deleted: true }>(`/backend/contacts/${id}`, { method: 'DELETE' });
export const recordConsent = (id: string, input: { purpose?: 'service' | 'promotional'; granted: boolean; wording?: string }) =>
  call<ConsentState & { purpose: string }>(`/backend/contacts/${id}/consent`, { method: 'POST', ...json(input) });

export type BulkAction = 'add_tag' | 'remove_tag' | 'add_to_list' | 'remove_from_list' | 'delete';
export const bulkContacts = (select: { ids: string[] } | { filter: ContactFilter }, action: BulkAction, value?: string) =>
  call<{ changed: number; failed?: number }>('/backend/contacts/bulk', { method: 'POST', ...json({ select, action, value }) });

export const listFields = () => call<Paged<ContactField>>('/backend/contact-fields');
export const addField = (input: { key: string; label: string; type: FieldType; options?: string[] }) =>
  call<ContactField>('/backend/contact-fields', { method: 'POST', ...json(input) });
export const deleteField = (id: string) => call<{ deleted: true }>(`/backend/contact-fields/${id}`, { method: 'DELETE' });

/** Contacts makes a list with this name when people are ticked and "Call these people" is pressed; it is not shown as a list of the company's own. */
export const PICKED_LIST = 'People chosen';
export const isPickedList = (l: { name: string }) => l.name.startsWith(PICKED_LIST);
export const listLists = () => call<Paged<ContactList & { createdAt: string }>>('/backend/contact-lists');
export const addList = (name: string) => call<ContactList>('/backend/contact-lists', { method: 'POST', ...json({ name }) });
export const renameList = (id: string, name: string) =>
  call<{ id: string; name: string }>(`/backend/contact-lists/${id}`, { method: 'PATCH', ...json({ name }) });
export const deleteList = (id: string) => call<{ deleted: true }>(`/backend/contact-lists/${id}`, { method: 'DELETE' });

export const listViews = () => call<Paged<ContactView>>('/backend/contact-views');
export const addView = (name: string, filter: ContactFilter) =>
  call<ContactView>('/backend/contact-views', { method: 'POST', ...json({ name, filter }) });
export const deleteView = (id: string) => call<{ deleted: true }>(`/backend/contact-views/${id}`, { method: 'DELETE' });

// --- Spreadsheet upload ---------------------------------------------------------

export interface ImportColumn {
  name: string;
  /** What the server thinks the column is: name, phone, email, language, timeZone, tags, field:<key>, or null. */
  target: string | null;
}
export interface UploadedImport {
  id: string;
  fileName: string;
  totalRows: number;
  columns: ImportColumn[];
  sample: Record<string, string>[];
}
export interface ImportPreview {
  total: number;
  ready: number;
  existing: number;
  needsFixing: number;
  blocked: number;
  repeated: number;
  rows: { row: number; reason: string }[];
}
export interface ImportProgress {
  id: string;
  status: 'uploaded' | 'previewed' | 'running' | 'done' | 'failed';
  fileName: string;
  totalRows: number;
  processedRows: number;
  percent: number;
  created: number;
  updated: number;
  skipped: number;
  error: string | null;
  listId: string | null;
}

export const uploadImport = (fileName: string, text: string) =>
  call<UploadedImport>('/backend/contact-imports', {
    method: 'POST',
    body: text,
    // The server reads a CSV or TSV body as it is; the name travels in a header.
    headers: { 'content-type': /\.tsv$/i.test(fileName) ? 'text/tab-separated-values' : 'text/csv', 'x-file-name': fileName.replace(/[^\x20-\x7e]/g, '_') },
  });
export const previewImport = (id: string, mapping: Record<string, string | null>) =>
  call<ImportPreview>(`/backend/contact-imports/${id}/preview`, { method: 'POST', ...json({ mapping }) });
export const confirmImport = (id: string, input: { agreed: boolean; wording?: string; listId: string | null }) =>
  call<ImportProgress>(`/backend/contact-imports/${id}/confirm`, { method: 'POST', ...json(input) });
export const getImport = (id: string) => call<ImportProgress>(`/backend/contact-imports/${id}`);
export const skippedRowsUrl = (id: string) => `/backend/contact-imports/${id}/skipped.csv`;
