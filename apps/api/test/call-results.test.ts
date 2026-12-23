/** What a call about any subject leaves behind: typed fields resting on the person's words, one outcome, a summary. */
import { describe, expect, it } from 'vitest';
import { askedNotToBeCalled, extractCallResults, coerce } from '../src/calls/results.js';
import { AgentConfiguration } from '../src/agents/configuration.js';

const config = AgentConfiguration.parse({
  identity: { displayName: 'M' },
  purpose: 'x',
  fields: [
    { key: 'address_ok', label: 'Is the address right?', type: 'yes_no' },
    { key: 'units', label: 'How many?', type: 'number' },
    { key: 'slot', label: 'Slot?', type: 'choice', options: ['morning', 'evening'] },
    { key: 'when', label: 'Which day?', type: 'date' },
    { key: 'note', label: 'Anything else?' },
  ],
  outcomes: [{ code: 'confirmed', label: 'Confirmed', when: '' }],
});

const transcript = [
  { role: 'agent', message: 'Is the address right? And how many do you want?' },
  { role: 'user', message: 'Yes, that is right. Twelve please, in the evening.' },
  { role: 'agent', message: 'I will note the 5th of January.' },
];

function fakeFetch(reply: unknown) {
  return (async () =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }), { status: 200 })) as unknown as typeof fetch;
}
const run = (reply: unknown) =>
  extractCallResults(
    { fields: config.fields, outcomes: config.outcomes, transcript },
    { apiKey: 'k', model: 'm', fetchFn: fakeFetch(reply) },
  );

describe('extractCallResults', () => {
  it('keeps typed values that rest on the person\'s words, one outcome and the summary', async () => {
    const r = await run({
      summary: 'They confirmed the address and want twelve in the evening.',
      outcome: 'confirmed',
      fields: [
        { key: 'address_ok', value: 'yes', quote: 'Yes, that is right' },
        { key: 'units', value: '12', quote: 'Twelve please' },
        { key: 'slot', value: 'Evening', quote: 'in the evening' },
      ],
    });
    expect(r).toEqual({
      fields: { address_ok: true, units: 12, slot: 'evening' },
      outcome: 'confirmed',
      summary: 'They confirmed the address and want twelve in the evening.',
      askedForPerson: false,
    });
  });

  it('marks a call where the person asked for a human, only on their own words', async () => {
    const said = (message: string) => [{ role: 'agent', message: 'Shall I connect you to a person?' }, { role: 'user', message }];
    const read = (quote: string, message: string) =>
      extractCallResults(
        { fields: [], outcomes: [], transcript: said(message) },
        { apiKey: 'k', model: 'm', fetchFn: fakeFetch({ summary: 's', outcome: '', fields: [], asked_for_person: quote }) },
      ).then((r) => r?.askedForPerson);
    expect(await read('let me talk to a person', 'No, let me talk to a person please.')).toBe(true);
    expect(await read('किसी इंसान से बात कराइए', 'मुझे किसी इंसान से बात कराइए।')).toBe(true);
    expect(await read('connect you to a person', 'What are your hours?')).toBe(false); // the assistant's words
    expect(await read('', 'Are you a machine?')).toBe(false);
  });

  it('drops a value with no quote, a quote the person never said, or words only the assistant said', async () => {
    const r = await run({
      summary: 's',
      outcome: 'made_up',
      fields: [
        { key: 'units', value: '12', quote: '' },
        { key: 'when', value: '2027-01-05', quote: 'the 5th of January' }, // the assistant said it, not the person
        { key: 'note', value: 'wants a gift', quote: 'please add a gift' },
        { key: 'unknown_key', value: 'x', quote: 'Yes' },
      ],
    });
    expect(r?.fields).toEqual({});
    expect(r?.outcome).toBeNull();
  });

  it('drops values that do not fit their type', () => {
    const f = (key: string) => config.fields.find((x) => x.key === key)!;
    expect(coerce(f('units'), 'about ten')).toBeUndefined();
    expect(coerce(f('units'), '1,200')).toBe(1200);
    expect(coerce(f('address_ok'), 'maybe')).toBeUndefined();
    expect(coerce(f('slot'), 'night')).toBeUndefined();
    expect(coerce(f('when'), '2026-02-30')).toBeUndefined();
    expect(coerce(f('when'), '2026-12-23')).toBe('2026-12-23');
    const rating = AgentConfiguration.parse({ identity: { displayName: 'M' }, purpose: 'x', fields: [{ key: 'score', label: 'Rate?', type: 'rating' }] }).fields[0]!;
    expect([coerce(rating, '4'), coerce(rating, '7'), coerce(rating, '2.5')]).toEqual([4, undefined, undefined]);
  });

  it('answers null when the person said nothing, or the model fails', async () => {
    const silent = await extractCallResults(
      { fields: config.fields, outcomes: config.outcomes, transcript: [{ role: 'agent', message: 'Hello?' }] },
      { apiKey: 'k', model: 'm', fetchFn: fakeFetch({}) },
    );
    expect(silent).toBeNull();
    const broken = await extractCallResults(
      { fields: config.fields, outcomes: config.outcomes, transcript },
      { apiKey: 'k', model: 'm', fetchFn: (async () => new Response('no', { status: 400 })) as unknown as typeof fetch },
    );
    expect(broken).toBeNull();
  });
});

describe('askedNotToBeCalled', () => {
  const said = [
    { role: 'agent', message: 'We will not call you again.' },
    { role: 'user', message: 'मुझे दोबारा फ़ोन मत कीजिए।' },
  ];
  const ask = (reply: unknown, transcript = said) => askedNotToBeCalled(transcript, { apiKey: 'k', model: 'm', fetchFn: fakeFetch(reply) });

  it('yes only when it rests on the person\'s own words', async () => {
    expect(await ask({ asked: true, quote: 'मुझे दोबारा फ़ोन मत कीजिए' })).toBe(true);
    expect(await ask({ asked: true, quote: 'never call me' })).toBe(false); // made up
    expect(await ask({ asked: true, quote: 'We will not call you again' })).toBe(false); // the assistant said it
    expect(await ask({ asked: true, quote: '' })).toBe(false);
    expect(await ask({ asked: false, quote: 'मुझे दोबारा फ़ोन मत कीजिए' })).toBe(false);
    expect(await ask({ asked: true, quote: 'x' }, [said[0]!])).toBe(false); // nobody spoke
  });

  it('throws when the model can\'t be reached, so the job is tried again', async () => {
    const down = (async () => new Response('no', { status: 400 })) as unknown as typeof fetch;
    await expect(askedNotToBeCalled(said, { apiKey: 'k', model: 'm', fetchFn: down })).rejects.toThrow();
  });
});
