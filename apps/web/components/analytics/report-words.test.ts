import { describe, expect, it } from 'vitest';
import { callsLink, chartDays, compareRows, filterOfView, lengthText, minutesFigure, percentText, periodRange, rangeLabel, resultsTotal, rupeesFigure, searchOfView, viewFromSearch } from './report-words';

const now = new Date('2026-12-23T20:00:00Z'); // 24 Dec 01:30 in India, still 23 Dec in London

describe('periods', () => {
  it('cuts days in the chosen zone', () => {
    expect(periodRange('today', 'Asia/Kolkata', {}, now)).toEqual({ from: '2026-12-24', to: '2026-12-24' });
    expect(periodRange('today', 'Europe/London', {}, now)).toEqual({ from: '2026-12-23', to: '2026-12-23' });
  });
  it('counts seven and thirty days with today included', () => {
    expect(periodRange('7d', 'UTC', {}, now)).toEqual({ from: '2026-12-17', to: '2026-12-23' });
    expect(periodRange('30d', 'UTC', {}, now)).toEqual({ from: '2026-11-24', to: '2026-12-23' });
  });
  it('starts the month on the 1st', () => {
    expect(periodRange('month', 'UTC', {}, now)).toEqual({ from: '2026-12-01', to: '2026-12-23' });
  });
  it('keeps own dates as typed', () => {
    expect(periodRange('custom', 'UTC', { from: '2026-12-01' }, now)).toEqual({ from: '2026-12-01' });
  });
});

describe('the address', () => {
  it('writes nothing for the usual page', () => {
    expect(searchOfView({ period: '30d', tz: 'Asia/Kolkata' })).toBe('');
  });
  it('reads back what it wrote', () => {
    const v = { period: 'custom' as const, from: '2026-12-01', to: '2026-12-15', tz: 'UTC', assistantId: 'a1', campaignId: 'c1' };
    expect(viewFromSearch(searchOfView(v))).toEqual(v);
  });
  it('ignores a period or day it does not know', () => {
    expect(viewFromSearch('period=forever&from=soon')).toEqual({ period: '30d', tz: 'Asia/Kolkata' });
    expect(viewFromSearch('tz=Nowhere/Land').tz).toBe('Asia/Kolkata');
  });
  it('asks the server in days, leaving India out', () => {
    expect(filterOfView({ period: 'today', tz: 'Asia/Kolkata', assistantId: 'a1' }, now)).toEqual({ from: '2026-12-24', to: '2026-12-24', assistantId: 'a1' });
    expect(filterOfView({ period: 'today', tz: 'UTC' }, now)).toEqual({ from: '2026-12-23', to: '2026-12-23', tz: 'UTC' });
  });
  it('links to Calls with the same filter', () => {
    expect(callsLink({ from: '2026-12-01', to: '2026-12-02', campaignId: 'c1' })).toBe('/calls?from=2026-12-01&to=2026-12-02&campaignId=c1');
    expect(callsLink({})).toBe('/calls');
  });
});

describe('numbers in words', () => {
  it('shows a dash for nothing to divide, never 0%', () => {
    expect(percentText(null)).toBe('–');
    expect(percentText(0)).toBe('0%');
    expect(lengthText(null)).toBe('–');
    expect(lengthText(65)).toBe('1:05');
  });
  it('shows nothing for cost this person may not see', () => {
    expect(minutesFigure(null)).toBeNull();
    expect(minutesFigure(0)).toBe('0');
    expect(minutesFigure(2.456)).toBe('2.46');
    expect(rupeesFigure(null)).toBeNull();
    expect(rupeesFigure(1234.5)).toBe('₹1,234.50');
  });
  it('adds the bars', () => {
    expect(resultsTotal([{ count: 3 }, { count: 4 }])).toBe(7);
  });
});

describe('chart days', () => {
  it('fills days with no calls and counts both directions', () => {
    const days = chartDays([{ day: '2026-12-02', dialled: 2, incoming: 1 }], '2026-12-01', '2026-12-03');
    expect(days.map((d) => [d.day, d.calls])).toEqual([[1, 0], [2, 3], [3, 0]]);
  });
  it('is empty with no days at all', () => {
    expect(chartDays([])).toEqual([]);
  });
});

describe('labels and comparison', () => {
  it('says the range', () => {
    expect(rangeLabel('2026-12-23', '2026-12-23')).toBe('23 Dec 2026');
    expect(rangeLabel('2026-12-01', '2026-12-23')).toBe('1 Dec to 23 Dec 2026');
    expect(rangeLabel('2025-12-20', '2026-01-02')).toBe('20 Dec 2025 to 2 Jan 2026');
    expect(rangeLabel()).toBe('all time');
  });
  it('puts two versions side by side and drops cost for a role that may not see it', () => {
    const n = (calls: number, cost: number | null) =>
      ({ calls, dialled: calls, answered: 1, answerRate: 50, completed: 1, completionRate: 100, averageSeconds: 65, medianSeconds: null, goal: null, minutesCharged: cost }) as never;
    const rows = compareRows(n(4, 2), n(6, 3));
    expect(rows[0]).toEqual({ label: 'Calls', a: '4', b: '6' });
    expect(rows.find((r) => r.label === 'Picked up')).toEqual({ label: 'Picked up', a: '1 (50%)', b: '1 (50%)' });
    expect(rows.find((r) => r.label === 'Middle length')).toEqual({ label: 'Middle length', a: '–', b: '–' });
    expect(rows.at(-1)!.label).toBe('Minutes charged');
    expect(compareRows(n(4, null), n(6, null)).some((r) => r.label === 'Minutes charged')).toBe(false);
  });
});
