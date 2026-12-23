import { describe, expect, it } from 'vitest';
import type { Campaign } from './api';
import { ago, called, leftOutText, calledText, FAILURES, numberProblems, REASON_CHOICES, changedCount, changes, estimateLines, formOf, fromInput, openTab, reasonsText, staleName, staleText, statusLine, timeLeft, toInput, usedDetails, valueText, detailProblem } from './words';

const base = (p: Partial<Campaign> = {}): Campaign => ({
  id: 'c1', name: 'Dec', state: 'draft', pauseReason: null, pauseText: null, revision: 3, assistant: { id: 'a', name: 'Maya', versionNumber: null, latestVersionNumber: 1, status: 'published' },
  purpose: 'service', lists: [{ id: 'l1', name: 'A', count: 5 }], leaveOut: [], details: {}, startsAt: null, endsAt: null, days: [0, 1, 2, 3, 4, 5, 6], startHour: null, endHour: null,
  callsAtOnce: 2, callsPerDay: null, extraTries: 2, budgetMinutes: null, callingNumber: null, practice: false, createdAt: '2026-12-23T01:00:00Z', createdByName: 'Meera', startedAt: null,
  finishedAt: null, counts: { people: 12, waiting: 5, calling: 1, retry: 0, done: 3, noConnect: 1, skipped: 2 }, percentDone: 40, minutesUsed: 4, nextCallAt: null, waitingText: null,
  minutesLeftEstimate: null, limitedByWorkspace: null, editable: ['name', 'callsAtOnce', 'startHour', 'endHour'], actions: [], ...p,
});

describe('campaign words', () => {
  it('opens Set up for a draft or a scheduled one, Progress otherwise', () => {
    expect(openTab({ state: 'draft' })).toBe('setup');
    expect(openTab({ state: 'scheduled' })).toBe('setup');
    expect(openTab({ state: 'paused' })).toBe('progress');
  });
  it('says one plain line per state, with the server’s own words first', () => {
    expect(statusLine(base({ state: 'running', waitingText: 'Waiting for calling hours. Next calls Monday 10 am.', practice: true }))).toBe('Waiting for calling hours. Next calls Monday 10 am. Practice: no real phone rings.');
    expect(statusLine(base({ state: 'paused', pauseText: 'Paused: out of minutes. Add minutes, then choose Resume.' }))).toMatch(/^Paused: out of minutes/);
    expect(statusLine(base({ state: 'paused' }))).toMatch(/You|resume/);
  });
  it('counts called out of those to call', () => {
    expect(calledText(base())).toBe('Not started');
    expect(calledText(base({ state: 'running' }))).toBe('4 of 10 called');
  });
  it('gives no time left before 10 calls have finished', () => {
    expect(timeLeft({ state: 'running', minutesLeftEstimate: null })).toBe('Not enough calls yet');
    expect(timeLeft({ state: 'running', minutesLeftEstimate: 12 })).toBe('About 12 minutes');
    expect(timeLeft({ state: 'finished', minutesLeftEstimate: null })).toBeNull();
  });
  it('does not say too few calls when 10 have finished and the next call is later', () => {
    const counts = { waiting: 0, calling: 0, done: 8, noConnect: 2 };
    expect(timeLeft({ state: 'running', minutesLeftEstimate: null, counts: { ...counts, waiting: 3 } })).toBeNull();
    expect(timeLeft({ state: 'running', minutesLeftEstimate: null, counts: { ...counts, waiting: 3, done: 2 } })).toBe('Not enough calls yet');
  });
  it('counts a person waiting for a second try as called', () => {
    expect(called({ people: 39, waiting: 0, calling: 0, retry: 7, done: 20, noConnect: 12, skipped: 0 })).toBe(39);
  });
  it('gives no time left when only people to ring again later are left', () => {
    expect(timeLeft({ state: 'running', minutesLeftEstimate: 0, counts: { waiting: 0, calling: 0, done: 0, noConnect: 0 } })).toBeNull();
    expect(timeLeft({ state: 'running', minutesLeftEstimate: 0, counts: { waiting: 2, calling: 0, done: 0, noConnect: 0 } })).toBe('Less than a minute');
  });
  it('asks for every reason the server leaves people out for, once each', () => {
    for (const code of ['consent_expired', 'dnd', 'calls_blocked', 'country_not_allowed', 'no_consent', 'platform_blocked_number', 'promotional_not_allowed']) {
      expect(FAILURES.find((f) => f.code === code)?.state, code).toBe('skipped');
    }
    const codes = REASON_CHOICES.map((r) => r.code);
    expect(new Set(codes).size).toBe(codes.length);
  });
  it('says which limits are not whole numbers', () => {
    expect(numberProblems({ callsAtOnce: '2', callsPerDay: '', budgetMinutes: '30' })).toEqual({});
    expect(Object.keys(numberProblems({ callsAtOnce: '2.5', callsPerDay: '0', budgetMinutes: '1.5' }))).toEqual(['callsAtOnce', 'callsPerDay', 'budgetMinutes']);
    expect(numberProblems({ callsAtOnce: '', callsPerDay: '', budgetMinutes: '' })).toHaveProperty('callsAtOnce');
  });
  it('reads the refusals back', () => {
    expect(staleName('Changed by Asha, reload.')).toBe('Asha');
    expect(staleText('Asha')).toBe('Changed by Asha. Reload to see it.');
    expect(changedCount('The count changed to 479.')).toBe(479);
    expect(changedCount('nothing')).toBeNull();
  });
  it('says how old the numbers are', () => {
    expect(ago(12)).toBe('Last updated 12 seconds ago');
    expect(ago(125)).toBe('Last updated 2 minutes ago');
  });
  it('reads India time both ways', () => {
    expect(fromInput('2026-12-24T10:00')).toBe('2026-12-24T04:30:00.000Z');
    expect(toInput('2026-12-24T04:30:00.000Z')).toBe('2026-12-24T10:00');
  });
  it('finds the details the words need, leaving out the built-in ones', () => {
    expect(usedDetails(['Hi {{first_name}} from {{company}}, your {{Appointment_Time}}', '{{offer}} and {{appointment_time}}', null])).toEqual(['appointment_time', 'offer']);
  });
  it('checks the campaign’s own details', () => {
    expect(detailProblem([{ name: 'offer', value: '10%' }])).toBeNull();
    expect(detailProblem([{ name: 'bad name', value: 'x' }])).toMatch(/letters/);
    expect(detailProblem([{ name: 'a', value: '1' }, { name: 'A', value: '2' }])).toMatch(/own name/);
  });
  it('sends only what changed and may change', () => {
    const c = base();
    expect(changes(c, formOf(c))).toEqual({});
    expect(changes(c, { ...formOf(c), name: ' New ', callsAtOnce: '3', listIds: ['x'] })).toEqual({ name: 'New', callsAtOnce: 3 });
    expect(changes(c, { ...formOf(c), startHour: 10, endHour: 17 })).toEqual({ startHour: 10, endHour: 17 });
  });
  it('writes the estimate and warns when minutes are short', () => {
    const e = { people: 10, minMinutes: null, maxMinutes: 80, minRupees: null, maxRupees: null, hasHistory: false, minutesLeft: 30, enoughMinutes: false };
    const r = estimateLines(e);
    expect(r.lines[0]).toBe('No call history yet. At most 80 minutes.');
    expect(r.warning).not.toBeNull();
    expect(estimateLines({ ...e, maxMinutes: 0 }).lines[0]).toBe('No call history yet.');
    expect(estimateLines({ ...e, maxMinutes: null, minutesLeft: null, enoughMinutes: true })).toEqual({ lines: [], warning: null });
  });
  it('words history values and retry reasons', () => {
    expect(valueText('Days', '1, 2')).toBe('Monday, Tuesday');
    expect(valueText('Start hour', '10')).toBe('10 am');
    expect(valueText('Name', 'none')).toBe('Not set');
    expect(reasonsText('no_answer, busy')).toBe('Did not pick up, Line was busy');
  });
});

describe('who is left out', () => {
  it('says how many will be called and why the others will not', () => {
    expect(leftOutText({ people: 5, willCall: 1, reasons: [{ code: 'no_consent', label: 'Have not said yes to calls', count: 4 }] })).toBe('1 of 5 will be called. 4 have not said yes to calls.');
    expect(leftOutText({ people: 4, willCall: 3, reasons: [{ code: 'missing_detail', label: 'No appointment time saved', count: 1 }] })).toBe('3 of 4 will be called. 1 have no appointment time saved.');
    expect(leftOutText({ people: 3, willCall: 3, reasons: [] })).toBe('3 of 3 will be called.');
  });
});
