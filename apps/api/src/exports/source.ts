/**
 * What every export has in common: a source hands out rows a batch at a time (keyset, so memory stays flat), the
 * file is a header plus those rows, and every cell goes through csvCell.
 */

import type { withTenantContext } from '@platform/db';

import { csvCell } from '../privacy/export.js';

export type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

/** What the person who asked may see. Fixed when they ask; the file is only given to someone who may see the same. */
export interface Holds {
  phone: boolean;
  /** Names, summaries and answers (contacts.read or candidates.read). */
  people: boolean;
  transcripts: boolean;
  recordings: boolean;
}

export interface Rec {
  /** Where this row sits, to ask for the next batch. */
  cursor: string;
  head: unknown[];
  /** Saved answers by the question's label. */
  answers: Record<string, string>;
  tail: unknown[];
}

export interface Source {
  headHeaders: string[];
  tailHeaders: string[];
  count(tx: Tx): Promise<number>;
  /** `light`: leave out the big text (transcripts); used to learn the answer columns. */
  fetch(tx: Tx, after: string | null, limit: number, light: boolean): Promise<Rec[]>;
}

/** The India date and time of a moment, as people read it in a sheet. */
export const istStamp = (at: string | Date | null): string =>
  at ? new Date(new Date(at).getTime() + 330 * 60_000).toISOString().slice(0, 19).replace('T', ' ') : '';

export const yesNo = (v: unknown): string => (v === true ? 'Yes' : v === false ? 'No' : '');

/** A saved value as one cell. */
export const cellOf = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'boolean' ? yesNo(v) : typeof v === 'object' ? JSON.stringify(v) : String(v);

/** Same label twice would make two columns look like one: the later one gets a number. */
export function uniqueHeaders(names: string[]): string[] {
  const seen = new Set<string>();
  return names.map((n) => {
    let name = n;
    for (let i = 2; seen.has(name.toLowerCase()); i += 1) name = `${n} (${i})`;
    seen.add(name.toLowerCase());
    return name;
  });
}

export const line = (cells: unknown[]): string => `${cells.map(csvCell).join(',')}\r\n`;

/** A transcript as one cell: "Assistant: ..." and "Person: ..." lines. */
export function transcriptText(raw: unknown): string {
  if (!Array.isArray(raw)) return '';
  return raw
    .map((t) => {
      const turn = (t ?? {}) as Record<string, unknown>;
      const message = String(turn['message'] ?? '').trim();
      return message ? `${turn['role'] === 'user' ? 'Person' : 'Assistant'}: ${message}` : '';
    })
    .filter(Boolean)
    .join('\n');
}

export const packCursor = (...parts: string[]): string => JSON.stringify(parts);
export const unpackCursor = (raw: string): string[] => JSON.parse(raw) as string[];
