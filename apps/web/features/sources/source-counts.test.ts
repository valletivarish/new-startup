import { describe, expect, it } from 'vitest';
import { sourceLine, sourceRows } from './source-counts';

describe('source counts', () => {
  const counts = [
    { source: 'csv', count: 12, lastAt: '2026-10-22T08:30:00Z' },
    { source: 'manual', count: 3, lastAt: '2026-10-22T09:15:00Z' },
  ];

  it('names each source with the words the rows use, in the order the server sent', () => {
    expect(sourceRows(counts).map((r) => [r.label, r.count])).toEqual([
      ['Spreadsheet', 12],
      ['Typed in', 3],
    ]);
  });

  it('says every count and when the newest person arrived', () => {
    const line = sourceLine(counts);
    expect(line).toMatch(/^Spreadsheet 12 · Typed in 3 · last added /);
    expect(line).toContain('22 Oct');
  });

  it('is empty when nobody has come in', () => {
    expect(sourceLine([])).toBe('');
  });
});
