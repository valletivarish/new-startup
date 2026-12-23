import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../../lib/errors';
import { rings } from './assistant-page';
import { AssistantList } from './assistant-list';
import type { AssistantConfig, AssistantRow, StartingPoint } from './assistants-api';
import { QuestionsStep } from './questions-step';
import { sayOf } from './assistants-api';
import { ReadyPanel } from './ready-panel';
import { GoalStep, SoundStep } from './setup-steps';
import { StartingPointCards } from './starting-points';

const config: AssistantConfig = {
  identity: { displayName: 'Maya', persona: '', languages: ['ml-IN'], primaryLanguage: 'ml-IN', voice: null },
  purpose: 'Remind people.',
  conversation: { greeting: 'Hi {{first_name}}', closing: 'Bye', instructions: '', style: 'warm', pace: 'normal', formality: 'friendly', maxCallSeconds: null },
  callPurpose: null,
  startingPoint: 'appointment_reminder',
  direction: 'outgoing',
  affectsAPerson: null,
  fields: [{ key: 'confirmed', label: 'Will you come?', type: 'yes_no', options: [], ask: true, required: true }],
  outcomes: [{ code: 'done', label: 'Done', when: '', flag: null }],
  fallback: 'take_message',
};
const step = { config, edit: () => {}, problems: {} };

describe('assistant screens', () => {
  it('lists an assistant with its state and "Changes not live yet"', () => {
    const row: AssistantRow = {
      id: 'a1', name: 'Maya', status: 'published', currentVersion: 2, startingPoint: null, direction: 'incoming',
      hasUnpublishedChanges: true, publishedVersion: 2, lastCallAt: null, callsLast7Days: 0, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
    };
    const html = renderToStaticMarkup(<AssistantList assistants={[row]} />);
    expect(html).toContain('Maya');
    expect(html).toContain('Changes not live yet');
    expect(html).toContain('Live');
    expect(html).toContain('Make changes live');
  });

  it('shows the cards, and the hiring card only when asked', () => {
    const point = { key: 'survey', name: 'Ask a few survey questions', summary: 'Asks a short set.', direction: 'outgoing', callable: false } as StartingPoint;
    expect(renderToStaticMarkup(<StartingPointCards points={[point]} onPick={() => {}} hiring />)).toContain('make a job on the Jobs page');
    const without = renderToStaticMarkup(<StartingPointCards points={[point]} onPick={() => {}} hiring={false} />);
    expect(without).not.toContain('Jobs page');
    expect(without).toContain('More kinds of call');
    expect(without).toContain('only practise it');
  });

  it('shows the preview, the 1.5 note before saving, and no edit buttons without permission', () => {
    const goal = renderToStaticMarkup(<GoalStep {...step} canEdit keys={['first_name']} />);
    expect(goal).toContain('The person hears: ');
    expect(goal).toContain('First name');
    expect(goal).toContain('Hi Priya');
    const sound = renderToStaticMarkup(<SoundStep {...step} canEdit longestSeconds={480} defaultVoice={{ name: 'Anika', minutesPerMinute: 1.5 }} />);
    expect(sound).toContain('with the Anika voice and Malayalam, a 2-minute call is charged as 3 minutes');
    expect(renderToStaticMarkup(<QuestionsStep {...step} canEdit />)).toContain('Add question');
    const readOnly = renderToStaticMarkup(<QuestionsStep {...step} canEdit={false} />);
    expect(readOnly).not.toContain('Add question');
    expect(readOnly).not.toContain('Remove question');
  });

  it('names each problem with a button that jumps to it, and hides Make it live without the permission', () => {
    const props = {
      state: { status: 'draft', hasUnpublishedChanges: false },
      line: 'Next: write a greeting.',
      problems: [{ code: 'greeting_missing', field: 'conversation.greeting', message: 'Write a greeting.' }],
      checking: false, realCallsOff: false, dirty: false, hasDraft: true, busy: null,
      onSave: () => {}, onPublish: () => {}, onJump: () => {}, onPause: () => {}, onCopy: () => {}, onArchive: async () => {},
    };
    const all = { update: true, deploy: true, pause: true, create: true, archive: true };
    const html = renderToStaticMarkup(<ReadyPanel {...props} can={all} />);
    expect(html).toContain('Write a greeting.');
    expect(html).toContain('Go to it');
    expect(html).toContain('Make it live');
    const viewer = renderToStaticMarkup(<ReadyPanel {...props} can={{ update: false, deploy: false, pause: false, create: false, archive: false }} />);
    expect(viewer).not.toContain('>Make it live<');
    expect(viewer).not.toContain('>Save<');
    expect(viewer).not.toContain('Archive');
  });

  it('does not ring anyone with a survey or feedback assistant, so no agreement is asked for', () => {
    const published = (callPurpose: AssistantConfig['callPurpose']) => ({ published: { configuration: { ...config, callPurpose } }, draft: null }) as never;
    expect(rings(published('promotional'))).toBe(false);
    expect(rings(published('service'))).toBe(true);
  });

  it('shows the server\'s own plain sentence when typing is unavailable (503)', () => {
    const e = new ApiClientError(503, { code: 'service_unavailable', message: 'Typing to the assistant is not available right now. Try again shortly.' });
    expect(sayOf(e, 'get a reply')).toBe('Typing to the assistant is not available right now. Try again shortly.');
  });
});
