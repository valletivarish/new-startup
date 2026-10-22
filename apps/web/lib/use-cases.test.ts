import { describe, expect, it } from 'vitest';
import { HIRING_USE_CASE } from './use-cases';

describe('HIRING_USE_CASE', () => {
  it('is HRVoice with hiring nouns', () => {
    expect(HIRING_USE_CASE).toMatchObject({
      id: 'hiring',
      moduleName: 'HRVoice',
      live: true,
      labels: {
        workItem: { one: 'Job', many: 'Jobs' },
        contact: { one: 'Candidate', many: 'Candidates' },
        agentDefaultName: 'Hiring agent',
      },
    });
  });

  it('has the four stages, with decisions closing the queue', () => {
    expect(
      HIRING_USE_CASE.stages.map(({ value, label, family, glyph, closing }) => ({ value, label, family, glyph, closing })),
    ).toEqual([
      { value: 'new', label: 'No decision yet', family: 'queued', glyph: 'Clock', closing: false },
      { value: 'screening', label: 'On hold', family: 'decided', glyph: 'CirclePause', closing: false },
      { value: 'reviewed', label: 'Moved forward', family: 'decided', glyph: 'CircleCheck', closing: true },
      { value: 'declined', label: 'Not moving forward', family: 'decided', glyph: 'CircleX', closing: true },
    ]);
  });

  it('keeps each stage’s own words on the stage, not in tables beside it', () => {
    const words = HIRING_USE_CASE.stages.map((s) => [s.value, s.confirmPhrase, s.nobody, s.done('Asha')]);
    expect(words).toEqual([
      ['new', 'clear decision', 'Everyone here has a decision', 'Cleared the decision for Asha'],
      ['screening', 'put on hold', 'No one is on hold', 'Put Asha on hold'],
      ['reviewed', 'move forward', 'No one has moved forward yet', 'Moved Asha forward'],
      ['declined', 'not moving forward', 'No one is marked as not moving forward', 'Marked Asha as not moving forward'],
    ]);
  });
});
