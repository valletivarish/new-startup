/** The words on the documents screens (BRD 05 section 5). Pure, so they are tested beside the code. */

import type { Change, Refresh, VersionRow, WebsiteState } from './api';

/** How well a passage matches the question: a word and a number out of 100. */
export function matchWords(score: number): string {
  const n = Math.round(Math.min(1, Math.max(0, score)) * 100);
  const word = n >= 70 ? 'Strong match' : n >= 40 ? 'Fair match' : 'Weak match';
  return `${word}, ${n} out of 100`;
}

export const NOTHING_FOUND = 'Nothing found for that question.';

/** "Page 3" for a document with pages; nothing for pasted text and web pages. */
export const pageWords = (page: number | null) => (page === null ? null : `Page ${page}`);

const CHANGE: Record<Change, string> = {
  added: 'Added',
  replaced: 'Replaced',
  restored: 'Restored',
  refreshed: 'Refreshed',
  edited: 'Edited',
  reread: 'Read again',
};

/** What happened in one version of a document: "Restored from version 1". */
export function changeWords(v: Pick<VersionRow, 'change' | 'restoredFrom'>): string {
  const word = CHANGE[v.change] ?? 'Changed';
  return v.change === 'restored' && v.restoredFrom !== null ? `${word} from version ${v.restoredFrom}` : word;
}

export const REFRESH_WORDS: Record<Refresh, string> = { manual: 'Only when I ask', daily: 'Every day', weekly: 'Every week' };

/** One line for the state of a website read. */
export function websiteStateWords(w: Pick<WebsiteState, 'status' | 'pagesRead'>): string {
  if (w.status === 'pending') return 'Waiting to start';
  if (w.status === 'reading') return w.pagesRead > 0 ? `Reading your website: ${pagesWords(w.pagesRead)} so far` : 'Reading your website';
  if (w.status === 'failed') return 'Couldn’t read it';
  return 'Ready';
}

export const pagesWords = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;

/** The sentence under the replace box. */
export const REPLACE_NOTE = 'The old text keeps answering until the new one is ready.';
export const SAME_FILE = 'This is the same file';

/** Pasted questions: how many pairs and how many are left out. */
export const MAX_QUESTIONS = 500;
export const questionCountWords = (n: number) => `${n} of ${MAX_QUESTIONS} ${n === 1 ? 'question' : 'questions'}`;
export const QUESTIONS_SEARCH_FROM = 8;

/** The document keeps its name; its ending follows the new file, because the server checks the two agree. */
export const nameForFile = (name: string, fileName: string): string => {
  const ext = /\.[A-Za-z0-9]+$/.exec(fileName)?.[0];
  return ext ? name.replace(/\.(pdf|docx|pptx|txt|text|md)$/i, '') + ext : name;
};
