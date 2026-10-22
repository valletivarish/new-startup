/** Pure helpers for the support conversation in the "Ask anything" panel. */

import type { SupportMessage } from './support';

export type HelperTab = 'bot' | 'person';

/** Opens the "Ask anything" panel from anywhere on the page, on a tab: openChat('person'). */
export const OPEN_CHAT = 'site-chat:open';
export const openChat = (tab?: HelperTab) => window.dispatchEvent(new CustomEvent(OPEN_CHAT, { detail: { tab } }));

/** The footer's "Contact support" address opens the person tab. */
export const SUPPORT_HASH = '#contact-support';
export const tabForHash = (hash: string): HelperTab | null => (hash === SUPPORT_HASH ? 'person' : null);

/** A chat is dropped from this browser only when the server no longer knows it; a dropped connection or a busy server keeps it. */
export const shouldForgetChat = (status: number) => status === 404;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

export function clockTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function dayLabel(iso: string, now: Date): string {
  const d = new Date(iso);
  if (sameDay(d, now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(d, yesterday)) return 'Yesterday';
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

export type Row = { kind: 'day'; key: string; label: string } | { kind: 'message'; message: SupportMessage; first: boolean; last: boolean };

const RUN_GAP_MS = 10 * 60 * 1000;

/** Day dividers, and runs of one author's messages (first/last decide the avatar, the gap and the time). */
export function groupMessages(messages: readonly SupportMessage[], now: Date): Row[] {
  const rows: Row[] = [];
  let prev: SupportMessage | null = null;
  for (const message of messages) {
    const newDay = !prev || !sameDay(new Date(prev.createdAt), new Date(message.createdAt));
    if (newDay)
      rows.push({
        kind: 'day',
        key: `day-${message.id}`,
        label: dayLabel(message.createdAt, now),
      });
    const continues =
      !newDay &&
      prev !== null &&
      message.authorKind !== 'system' &&
      prev.authorKind === message.authorKind &&
      Date.parse(message.createdAt) - Date.parse(prev.createdAt) < RUN_GAP_MS;
    if (continues) {
      const last = rows[rows.length - 1];
      if (last?.kind === 'message') last.last = false;
    }
    rows.push({ kind: 'message', message, first: !continues, last: true });
    prev = message;
  }
  return rows;
}

/** The thread refreshes only for a known chat, on the shown tab, while the page is visible. */
export const shouldPollChat = (s: { token: string | null; active: boolean; hidden: boolean }) =>
  !!s.token && s.active && !s.hidden;
