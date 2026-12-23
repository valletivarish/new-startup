import { describe, expect, it } from 'vitest';
import { callsQuery, filtersFromSearch } from './api';
import { actionName, actionText, bookingLines, fieldName, notConfirmedText, slotText, sourceText, currentMonth, flagText, numberText, savedText, whoText } from './labels';

describe('calls address', () => {
  it('keeps the filters in the address and reads them back', () => {
    const filters = { from: '2026-12-01', result: 'no_answer', practice: true, direction: 'out' as const };
    expect(filtersFromSearch(callsQuery(filters))).toEqual(filters);
  });

  it('ignores words it does not know', () => {
    expect(filtersFromSearch('?direction=sideways&x=1&practice=0')).toEqual({});
  });

  it('shows a masked number as it came and formats a full one', () => {
    expect(numberText('••••4410', () => 'formatted')).toBe('••••4410');
    expect(numberText('+919876543210', () => 'formatted')).toBe('formatted');
  });

  it('says who a call was with, and saved answers and actions, in words', () => {
    const c = { who: null, practice: false, direction: 'out' as const };
    expect([whoText({ ...c, who: { name: 'Asha' } }), whoText({ ...c, practice: true }), whoText({ ...c, direction: 'in' }), whoText(c)]).toEqual(['Asha', 'Your team', 'Unknown caller', 'Person removed']);
    expect(whoText(c, false)).toBe('Name not shown to you');
    expect(savedText({ a: 1 })).toBe('a: 1');
    expect(savedText(['x', 'y'])).toBe('x, y');
    expect([true, false, 0, 'Friday', '', null, undefined].map(savedText)).toEqual(['Yes', 'No', '0', 'Friday', null, null, null]);
    expect(['ok', 'timed_out'].map((status) => actionText({ status }))).toEqual(['Done', 'Too slow']);
    expect(['done', 'failed', 'denied', 'not_confirmed', 'too_slow'].map((outcome) => actionText({ outcome }))).toEqual(['Done', 'Did not work', 'Not allowed', 'Not confirmed', 'Too slow']);
  });

  it('names this month in India time', () => {
    expect(currentMonth(new Date('2026-12-31T20:00:00Z'))).toBe('2027-01');
  });
});

describe('result mark', () => {
  it('names the flag an assistant result carries', () => {
    const r = (flag: 'callback_wanted' | 'follow_up' | null) => ({ result: { flag } });
    expect(flagText(r('callback_wanted'))).toBe('Call them back');
    expect(flagText(r('follow_up'))).toBe('Follow up');
    expect(flagText(r(null))).toBe('');
    expect(flagText({ result: null })).toBe('');
  });
});

describe('what the assistant did', () => {
  it('names actions in plain letters', () => {
    expect(actionName('find_order')).toBe('Find order');
    expect(actionName('calendar_book')).toBe('Booked a time');
  });

  it('writes a booking time on the person’s own clock', () => {
    expect(slotText('2026-12-16T10:00')).toBe('Wed, 16 Dec, 10:00 am');
    expect(slotText('2026-12-16T15:30')).toBe('Wed, 16 Dec, 3:30 pm');
    expect(slotText('soon')).toBeNull();
  });

  it('shows bookings, and says a practice call wrote nothing to the calendar', () => {
    const base = { actions: [], practice: true };
    expect(bookingLines({ ...base, calendar: [{ kind: 'booked', when: 'Wed, 16 Dec, 10:00 am', practice: true, at: '' }] })).toEqual([
      { text: 'Booked Wed, 16 Dec, 10:00 am', note: 'Practice: nothing was written to your calendar' },
    ]);
    const run = { name: 'calendar_book', status: 'ok', at: '', arguments: { start: '2026-12-16T10:00' } };
    expect(bookingLines({ actions: [run], practice: false })).toEqual([{ text: 'Booked Wed, 16 Dec, 10:00 am', note: null }]);
    expect(bookingLines({ actions: [], practice: false })).toEqual([]);
  });

  it('says why a call needs a person and where an answer came from', () => {
    expect(notConfirmedText(['confirm_order'])).toContain('Confirm order may not have gone through');
    expect(sourceText({ document: 'Prices.pdf', page: 2 })).toBe('Prices.pdf, page 2');
    expect(sourceText({ document: 'Prices.pdf', page: null })).toBe('Prices.pdf');
  });
});

describe('what the assistant saved', () => {
  it('reads field names the way a person does', () => {
    expect(fieldName('orderNumber')).toBe('Order number');
  });
});
