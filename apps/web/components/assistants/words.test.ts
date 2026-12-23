import { describe, expect, it } from 'vitest';
import type { AssistantConfig } from './assistants-api';
import {
  callLengthProblem,
  cleanConfig,
  compareVersions,
  limitProblems,
  nextStep,
  peopleFromCalls,
  premiumReason,
  preview,
  rowNext,
  withDocumentsCheck,
  slugKey,
  sourceLine,
  stepOf,
  targetOf,
} from './words';

const config = (patch: Partial<AssistantConfig> = {}): AssistantConfig => ({
  identity: { displayName: 'Maya', persona: '', languages: ['en-IN'], primaryLanguage: 'en-IN', voice: 'kore' },
  purpose: 'Remind people of their appointment.',
  conversation: { greeting: 'Hello', closing: 'Bye', instructions: '', style: 'warm', pace: 'normal', formality: 'friendly', maxCallSeconds: null },
  callPurpose: 'service',
  startingPoint: null,
  direction: 'outgoing',
  affectsAPerson: false,
  fields: [],
  outcomes: [{ code: 'done', label: 'Done', when: '', flag: null }],
  fallback: 'take_message',
  ...patch,
});

describe('publish problems point at a control', () => {
  it('maps each field to its step and control', () => {
    expect(targetOf({ field: 'conversation.greeting' })).toEqual({ step: 'goal', id: 'field-conversation-greeting' });
    expect(targetOf({ field: 'fields.2.label' })).toEqual({ step: 'questions', id: 'field-fields-2-label' });
    expect(targetOf({ field: 'outcomes' })).toEqual({ step: 'questions', id: 'field-outcomes' });
    expect(targetOf({ field: 'identity.languages' })).toEqual({ step: 'sound', id: 'field-identity-primaryLanguage' });
    expect(targetOf({ field: 'callPurpose' }).step).toBe('goal');
  });
});

describe('premium note', () => {
  it('is named for a premium voice, a premium language, and counted once for both', () => {
    expect(premiumReason(config())).toBeNull();
    expect(premiumReason(config({ identity: { ...config().identity, voice: 'anika' } }))).toBe('This costs a bit more: with the Anika voice, a 2-minute call is charged as 3 minutes.');
    expect(premiumReason(config({ identity: { ...config().identity, voice: 'anika', primaryLanguage: 'ml-IN' } }))).toBe(
      'This costs a bit more: with the Anika voice and Malayalam, a 2-minute call is charged as 3 minutes.',
    );
    // No voice chosen: the workspace default is premium.
    expect(premiumReason(config({ identity: { ...config().identity, voice: null } }))).toContain('Anika');
  });
});

describe('the one next step', () => {
  const base = { canEdit: true, dirty: false, status: 'draft', hasDraft: true, hasUnpublishedChanges: false, problems: [], incoming: false };
  it('asks to save before anything else, then names a problem, then publish', () => {
    expect(nextStep({ ...base, dirty: true })).toBe('Next: save your changes.');
    expect(nextStep({ ...base, problems: [{ code: 'x', field: 'purpose', message: 'Say what the call should do.' }] })).toBe('Next: one thing needs fixing before you can make it live.');
    expect(nextStep(base)).toContain('make it live');
    expect(nextStep({ ...base, status: 'published', hasUnpublishedChanges: true })).toContain('make them live');
  });
  it('is different for someone who cannot edit and for a live assistant', () => {
    expect(nextStep({ ...base, canEdit: false })).toContain('Not live yet');
    expect(nextStep({ ...base, status: 'published', incoming: true })).toContain('answers the numbers');
  });
});

describe('versions', () => {
  it('lists only what changed, and rows that exist on one side only', () => {
    const a = config();
    const b = config({
      purpose: 'Confirm orders.',
      fields: [{ key: 'ok', label: 'Is it right?', type: 'yes_no', options: [], ask: true, required: true }],
    });
    const changes = compareVersions(a, b);
    expect(changes.map((c) => c.label)).toEqual(['Goal', 'Question ok']);
    expect(changes[1]).toMatchObject({ before: null });
    expect(compareVersions(a, a)).toEqual([]);
  });
});

describe('limits and keys', () => {
  it('names text that is too long and never cuts it', () => {
    const c = config();
    c.conversation.greeting = 'x'.repeat(400);
    expect(limitProblems(c)).toEqual({ 'conversation.greeting': 'The greeting can be up to 300 characters.' });
    expect(limitProblems(config())).toEqual({});
  });
  it('checks the call length against the workspace', () => {
    expect(callLengthProblem(null, 480)).toBeNull();
    expect(callLengthProblem(9, 480)).toBe('The longest call is 8 minutes.');
    expect(callLengthProblem(0, 480)).toBe('The shortest call is 1 minute.');
    expect(callLengthProblem(31, 1800)).toBe('The longest call is 30 minutes.');
  });
  it('makes keys from words, never repeating one', () => {
    expect(slugKey('What is your order number?', [], 'question_1')).toBe('what_is_your_order_number');
    expect(slugKey('Order number', ['order_number'], 'q')).toBe('order_number_2');
    expect(slugKey('???', [], 'question_3')).toBe('question_3');
  });
  it('drops blank choices before saving', () => {
    const c = config({ fields: [{ key: 'c', label: 'Pick', type: 'choice', options: ['a', ' ', 'b\n'], ask: true, required: false }] });
    expect(cleanConfig(c).fields[0]!.options).toEqual(['a', 'b']);
  });
});

describe('preview', () => {
  it('fills known names with a sample and leaves unknown braces visible', () => {
    expect(preview('Hi {{first_name}}, order {{order_number}} {{nope}}', ['first_name'])).toBe('Hi Priya, order A1042 {{nope}}');
    expect(preview('Your {{reason}}', ['reason'])).toBe('Your [reason]');
  });
});

describe('rows and people', () => {
  it('gives each row one next step', () => {
    const row = { id: 'a', status: 'draft', hasUnpublishedChanges: false, callsLast7Days: 0, direction: 'outgoing' };
    expect(rowNext(row)?.label).toBe('Finish setting up');
    expect(rowNext({ ...row, status: 'published' })?.label).toBe('Add people');
    expect(rowNext({ ...row, status: 'published', direction: 'incoming' })?.href).toBe('/assistants/a/practice');
    expect(rowNext({ ...row, status: 'published', hasUnpublishedChanges: true })?.label).toBe('Make changes live');
    expect(rowNext({ ...row, status: 'archived' })).toBeNull();
  });
  it('counts a person once and skips unknown callers', () => {
    const who = { id: 'p1', name: 'Priya', phone: '••••1234' };
    const out = peopleFromCalls([
      { startedAt: '2026-12-23T10:00:00Z', direction: 'out', who, result: { label: 'Confirmed' } },
      { startedAt: '2026-12-22T10:00:00Z', direction: 'out', who, result: { label: 'No reply' } },
      { startedAt: '2026-12-22T09:00:00Z', direction: 'in', who: null, result: null },
    ]);
    expect(out).toEqual([{ id: 'p1', name: 'Priya', phone: '••••1234', calls: 2, lastAt: '2026-12-23T10:00:00Z', lastResult: 'Confirmed', direction: 'out' }]);
  });
});

describe('documents and actions in Set up', () => {
  it('sends each publish problem to its card', () => {
    expect(stepOf('knowledge')).toBe('knowledge');
    expect(stepOf('fallback')).toBe('knowledge');
    expect(stepOf('handover.number')).toBe('knowledge');
    expect(stepOf('calendar')).toBe('actions');
    expect(stepOf('actions.2')).toBe('actions');
    expect(targetOf({ field: 'actions.2' })).toEqual({ step: 'actions', id: 'field-actions-2' });
    expect(targetOf({ field: 'calendar' })).toEqual({ step: 'actions', id: 'field-calendar' });
  });

  it('describes a document set by size and state', () => {
    expect(sourceLine({ documentCount: 1, totalBytes: 4706, readyDocs: 1, pendingDocs: 0, failedDocs: 0 })).toEqual({ text: '1 document, 5 KB', state: 'ready' });
    expect(sourceLine({ documentCount: 3, totalBytes: 100, readyDocs: 1, pendingDocs: 1, failedDocs: 1 }).state).toBe('reading');
    expect(sourceLine({ documentCount: 0, totalBytes: 0, readyDocs: 0, pendingDocs: 0, failedDocs: 0 }).state).toBe('empty');
  });
});

describe('withDocumentsCheck', () => {
  it('asks for a document set when the starting point needs documents and none is chosen', () => {
    expect(withDocumentsCheck([], true, 0)?.map((p) => p.code)).toEqual(['documents_not_chosen']);
  });
  it('adds nothing when one is chosen, still loading, or not needed', () => {
    expect(withDocumentsCheck([], true, 1)).toEqual([]);
    expect(withDocumentsCheck([], true, undefined)).toEqual([]);
    expect(withDocumentsCheck([], false, 0)).toEqual([]);
    expect(withDocumentsCheck(null, true, 0)).toBeNull();
  });
});
