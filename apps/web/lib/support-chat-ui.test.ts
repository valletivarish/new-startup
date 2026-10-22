import { describe, expect, it } from 'vitest';
import { clockTime, dayLabel, groupMessages, shouldForgetChat, shouldPollChat, tabForHash } from './support-chat-ui';
import type { SupportMessage } from './support';

const at = (d: string, h: number, m: number) => new Date(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).toISOString();
const msg = (id: string, authorKind: SupportMessage['authorKind'], createdAt: string): SupportMessage => ({ id, authorKind, body: id, createdAt });

describe('tabForHash', () => {
  it('opens the person tab for the support deep link', () => {
    expect(tabForHash('#contact-support')).toBe('person');
  });
  it('leaves every other hash alone', () => {
    expect(tabForHash('')).toBeNull();
    expect(tabForHash('#faq')).toBeNull();
    expect(tabForHash('#contact-support-2')).toBeNull();
  });
});

describe('dayLabel and clockTime', () => {
  const now = new Date('2026-10-22T15:00:00');
  it('names today and yesterday, dates the rest', () => {
    expect(dayLabel(at('2026-10-22', 9, 5), now)).toBe('Today');
    expect(dayLabel(at('2026-10-21', 23, 59), now)).toBe('Yesterday');
    expect(dayLabel(at('2026-10-12', 8, 0), now)).toBe('12 Oct');
    expect(dayLabel(at('2025-10-12', 8, 0), now)).toBe('12 Oct 2025');
  });
  it('shows a 24 hour clock', () => {
    expect(clockTime(at('2026-10-22', 9, 5))).toBe('09:05');
    expect(clockTime('not a date')).toBe('');
  });
});

describe('groupMessages', () => {
  const now = new Date('2026-10-22T15:00:00');
  it('adds a day divider when the day changes and groups a run by one author', () => {
    const rows = groupMessages(
      [
        msg('a', 'customer', at('2026-10-21', 10, 0)),
        msg('b', 'staff', at('2026-10-22', 9, 0)),
        msg('c', 'staff', at('2026-10-22', 9, 1)),
        msg('d', 'customer', at('2026-10-22', 9, 5)),
      ],
      now,
    );
    expect(rows.map((r) => (r.kind === 'day' ? `day:${r.label}` : r.message.id))).toEqual(['day:Yesterday', 'a', 'day:Today', 'b', 'c', 'd']);
    const flags = rows.flatMap((r) => (r.kind === 'message' ? [[r.first, r.last]] : []));
    expect(flags).toEqual([
      [true, true],
      [true, false],
      [false, true],
      [true, true],
    ]);
  });
  it('splits a run after ten quiet minutes and never groups system messages', () => {
    const rows = groupMessages(
      [
        msg('a', 'staff', at('2026-10-22', 9, 0)),
        msg('b', 'staff', at('2026-10-22', 9, 30)),
        msg('s', 'system', at('2026-10-22', 9, 31)),
        msg('c', 'staff', at('2026-10-22', 9, 32)),
      ],
      now,
    );
    expect(rows.flatMap((r) => (r.kind === 'message' ? [r.first] : []))).toEqual([true, true, true, true]);
  });
});

describe('shouldForgetChat', () => {
  it('forgets a chat only when the server says it does not exist', () => {
    expect(shouldForgetChat(404)).toBe(true);
    expect(shouldForgetChat(0)).toBe(false);
    expect(shouldForgetChat(500)).toBe(false);
    expect(shouldForgetChat(429)).toBe(false);
  });
});

describe('shouldPollChat', () => {
  it('polls only a known chat, on the shown tab, in a visible page', () => {
    expect(shouldPollChat({ token: 't', active: true, hidden: false })).toBe(true);
    expect(shouldPollChat({ token: null, active: true, hidden: false })).toBe(false);
    expect(shouldPollChat({ token: 't', active: false, hidden: false })).toBe(false);
    expect(shouldPollChat({ token: 't', active: true, hidden: true })).toBe(false);
  });
});
