import { describe, expect, it } from 'vitest';
import { callCard, callVoiceLine, hasJobDescription, jobReadiness, jobStatusLabel, knowledgeWarningLines, lineState, readinessLine, sameQuestions } from './setup';

const job = {
  description: '',
  hasJdDocs: false,
  agentId: 'agent-1',
  status: 'open',
  screeningQuestions: [{ id: 'q1', label: 'Notice period?' }],
};
const longText = 'Warehouse supervisor, Chakan. Runs a shift of 30.';

describe('callVoiceLine', () => {
  it('says voice and language, never an agent name', () => {
    expect(callVoiceLine({ voicePersona: 'kore', screeningLanguage: 'en' })).toBe('Kore · English');
    expect(callVoiceLine({ screeningLanguage: 'hi' })).toBe('Hindi');
  });
});

describe('job readiness', () => {
  it('counts saved text of 20+ characters or attached files as the description', () => {
    expect(hasJobDescription({ description: 'Too short', hasJdDocs: false })).toBe(false);
    expect(hasJobDescription({ description: longText, hasJdDocs: false })).toBe(true);
    expect(hasJobDescription({ description: '', hasJdDocs: true })).toBe(true);
  });

  it('is ready once the description is in and the agent is live', () => {
    const r = jobReadiness({ ...job, description: longText }, [], true, 'connected');
    expect(r.ready).toBe(true);
    expect(r.phoneReady).toBe(true);
    expect(readinessLine(r)).toBe('Ready for calls.');
    expect(readinessLine({ ...r, status: 'draft' })).toBe('Set up for calls. Make the job active when you start calling.');
  });

  it('never says ready for calls while the calling number isn’t connected', () => {
    const r = jobReadiness({ ...job, description: longText }, [], true, lineState(false));
    expect(r.ready).toBe(true);
    expect(r.phoneReady).toBe(false);
    expect(readinessLine(r)).toBe(
      'Phone calls start once your calling number is connected. Test calls in your browser work now.',
    );
    expect(jobStatusLabel(r)).toBe('Active · browser test calls only');
    expect(jobStatusLabel({ ...r, line: 'connected' })).toBeNull();
    expect(readinessLine(jobReadiness({ ...job, description: longText }, [], true, lineState(null)))).toBeNull();
    expect(lineState(undefined, true)).toBe('unknown');
  });

  it('names every missing step', () => {
    expect(readinessLine(jobReadiness({ ...job, agentId: null }, [], null, 'connected'))).toBe(
      'Before calling, add the job description and choose a call setup.',
    );
    expect(readinessLine(jobReadiness(job, [{ readyDocs: 0, pendingDocs: 1 }], false, 'connected'))).toBe(
      'Before calling, wait for the description file to be read and publish the call setup.',
    );
  });

  it('says nothing while the agent is being checked', () => {
    expect(readinessLine(jobReadiness(job, [], null, 'connected'))).toBeNull();
  });

  it('the job card shows the call setup, never Live, and says no "agent"', () => {
    const states = [
      callCard(true, true, 'connected'),
      callCard(true, true, 'not-connected'),
      callCard(true, false, 'connected'),
      callCard(true, null, 'checking'),
      callCard(false, null, 'checking'),
    ];
    expect(states[0]).toEqual({ badge: 'Ready', text: 'Ready to call.' });
    expect(states[1]).toEqual({ badge: 'Ready', text: 'Ready for test calls in your browser.' });
    expect(states[2]?.badge).toBe('Not ready');
    expect(states[3]?.badge).toBeNull();
    expect(states[4]?.badge).toBe('Not chosen');
    for (const s of states) {
      expect(s.badge).not.toBe('Live');
      expect(`${s.badge} ${s.text}`).not.toMatch(/agent/i);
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
