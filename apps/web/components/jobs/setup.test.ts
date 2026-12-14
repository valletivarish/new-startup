import { describe, expect, it } from 'vitest';
import { callCardText, callVoiceLine, hasJobDescription, jobReadiness, jobStatusLabel, knowledgeWarningLines, readinessLine, sameQuestions } from './setup';

const job = {
  description: '',
  hasJdDocs: false,
  status: 'open',
  screeningQuestions: [{ id: 'q1', label: 'Notice period?' }],
};
const longText = 'Warehouse supervisor, Chakan. Runs a shift of 30.';

describe('callVoiceLine', () => {
  it('says voice and language, never an agent name', () => {
    expect(callVoiceLine({ voicePersona: 'kore', screeningLanguage: 'en' })).toBe('Kore (female) · English');
    expect(callVoiceLine({ voicePersona: 'achird', voiceStyle: 'upbeat', screeningLanguage: 'ta' })).toBe('Achird (male) · Upbeat · Tamil');
    expect(callVoiceLine({ screeningLanguage: 'hi' })).toBe('Hindi');
  });
});

describe('job readiness', () => {
  it('counts saved text of 20+ characters or attached files as the description', () => {
    expect(hasJobDescription({ description: 'Too short', hasJdDocs: false })).toBe(false);
    expect(hasJobDescription({ description: longText, hasJdDocs: false })).toBe(true);
    expect(hasJobDescription({ description: '', hasJdDocs: true })).toBe(true);
  });

  it('is ready once the description is in', () => {
    const r = jobReadiness({ ...job, description: longText }, [], 'connected');
    expect(r.ready).toBe(true);
    expect(r.phoneReady).toBe(true);
    expect(readinessLine(r)).toBe('Ready for calls.');
    expect(readinessLine({ ...r, status: 'draft' })).toBe('Set up for calls. Make the job active when you start calling.');
  });

  it('never says ready for calls while the calling number isn’t connected', () => {
    const r = jobReadiness({ ...job, description: longText }, [], 'not-connected');
    expect(r.ready).toBe(true);
    expect(r.phoneReady).toBe(false);
    expect(readinessLine(r)).toBe(
      'Phone calls start once your calling number is connected. Test calls in your browser work now.',
    );
    expect(jobStatusLabel(r)).toBe('Active · browser test calls only');
    expect(jobStatusLabel({ ...r, line: 'connected' })).toBeNull();
    expect(readinessLine(jobReadiness({ ...job, description: longText }, [], 'checking'))).toBeNull();
  });

  it('names the one missing step: the description', () => {
    expect(readinessLine(jobReadiness(job, [], 'connected'))).toBe('Before calling, add the job description.');
    expect(readinessLine(jobReadiness(job, [{ readyDocs: 0, pendingDocs: 1 }], 'connected'))).toBe(
      'Before calling, wait for the description file to be read.',
    );
  });

  it('the call card never mentions a setup or an agent', () => {
    expect(callCardText('connected')).toBe('Ready to call.');
    expect(callCardText('not-connected')).toBe('Ready for test calls in your browser.');
    for (const line of ['connected', 'not-connected', 'checking', 'unknown'] as const) {
      expect(callCardText(line)).not.toMatch(/agent|setup/i);
    }
  });

  it('compares questions as they will be saved', () => {
    expect(sameQuestions([' Notice period? ', ''], ['Notice period?'])).toBe(true);
    expect(sameQuestions(['A', 'B'], ['B', 'A'])).toBe(false);
  });
});

describe('knowledgeWarningLines', () => {
  it('says plainly what will not reach the call', () => {
    expect(
      knowledgeWarningLines([
        { document: 'Handbook.pdf', reason: 'too_long', scope: 'company' },
        { document: 'Role pack.docx', reason: 'processing', scope: 'job' },
        { document: 'Scan.pdf', reason: 'failed', scope: 'job' },
      ]),
    ).toEqual([
      'Part of your documents won’t reach the call: Handbook.pdf is too long. Shorten it or split it.',
      'Role pack.docx is still being read. Calls placed now won’t use it.',
      'Scan.pdf couldn’t be read. Calls placed now won’t use it. Try uploading it again.',
    ]);
  });

  it('says nothing when everything reaches the call', () => {
    expect(knowledgeWarningLines([])).toEqual([]);
    expect(knowledgeWarningLines(undefined)).toEqual([]);
  });
});
