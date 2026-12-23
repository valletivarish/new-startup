import { describe, expect, it } from 'vitest';
import { mayExport, readyText, rowsText, untilText } from './downloads';

describe('downloads', () => {
  it('says rows in words', () => {
    expect(rowsText(1)).toBe('1 row');
    expect(rowsText(0)).toBe('0 rows');
    expect(rowsText(12345)).toBe('12,345 rows');
  });
  it('needs the right for each kind', () => {
    const can = (p: string) => ['contacts.export', 'contacts.read'].includes(p);
    expect(mayExport('contacts', can)).toBe(true);
    expect(mayExport('calls', can)).toBe(false);
    expect(mayExport('campaign', can)).toBe(false);
  });
  it('says until when', () => {
    expect(untilText('not a date')).toBe('');
    expect(untilText('2026-12-24T09:50:00Z')).toMatch(/^until 24 Dec( 2026)?, 3:20 pm, India time$/);
  });
  it('says what is ready', () => {
    expect(readyText(3, '2026-12-24T09:50:00Z')).toMatch(/^Your file has 3 rows\. You can save it again until 24 Dec( 2026)?, 3:20 pm, India time\.$/);
    expect(readyText(null, 'x')).toBe('Your file is ready.');
  });
});
