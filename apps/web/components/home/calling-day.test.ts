import { describe, expect, it } from 'vitest';
import { callingDay } from './calling-day';

// IST is UTC+5:30, so 03:30 UTC is 9:00 IST and 14:30 UTC is 20:00 IST.
const at = (utc: string) => callingDay(new Date(`2026-12-13T${utc}:00Z`));

describe('callingDay', () => {
  it('is closed before 9 am IST', () => {
    expect(at('03:29')).toMatchObject({ state: 'before', progress: 0, status: 'Calling opens at 9 am' });
  });
  it('opens at 9 am and counts down to 8 pm', () => {
    expect(at('03:30')).toMatchObject({ state: 'open', progress: 0, note: '11 h left, until 8 pm India time.' });
    expect(at('12:45')).toMatchObject({ state: 'open', note: '1 h 45 min left, until 8 pm India time.' });
    expect(at('14:20').note).toBe('10 min left, until 8 pm India time.');
  });
  it('closes at 8 pm IST', () => {
    expect(at('14:30')).toMatchObject({ state: 'after', progress: 1, status: 'Calling closed until 9 am tomorrow' });
  });
});
