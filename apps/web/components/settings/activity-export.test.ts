import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadAuditExportCsv } from '@/lib/api';
import { exportFileName, exportRangeLabel } from './activity-export';

describe('exportRangeLabel', () => {
  it('says which dates a download covers', () => {
    expect(exportRangeLabel('', '')).toBe('All dates');
    expect(exportRangeLabel('2026-10-01', '')).toBe('From 1 Oct 2026');
    expect(exportRangeLabel('', '2026-10-22')).toBe('Up to 22 Oct 2026');
    expect(exportRangeLabel('2026-10-01', '2026-10-22')).toBe('1 Oct 2026 to 22 Oct 2026');
  });
});

describe('exportFileName', () => {
  it('puts the dates in the file name', () => {
    expect(exportFileName('stage', '2026-10-01', '2026-10-22', '2026-10-23')).toBe('stage-moves-2026-10-01-to-2026-10-22.csv');
    expect(exportFileName('all', '2026-10-01', '', '2026-10-23')).toBe('activity-log-from-2026-10-01.csv');
    expect(exportFileName('all', '', '2026-10-22', '2026-10-23')).toBe('activity-log-up-to-2026-10-22.csv');
    expect(exportFileName('all', '', '', '2026-10-23')).toBe('activity-log-2026-10-23.csv');
  });
});

describe('downloadAuditExportCsv', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the chosen dates and kind to the server, and leaves out dates that are not set', async () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: { body: string }) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return new Response('created_at,event\n# export_meta count=0 truncated=false\n', { status: 200 });
      }),
    );
    await downloadAuditExportCsv({ kind: 'stage', from: '2026-10-01', to: '2026-10-22' });
    await downloadAuditExportCsv({ kind: 'all' });
    expect(calls[0]).toMatchObject({ url: expect.stringContaining('/audit/export.csv'), body: { kind: 'stage', from: '2026-10-01', to: '2026-10-22' } });
    expect(calls[1]!.body).toEqual({ kind: 'all' });
  });
});
