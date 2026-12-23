'use client';

import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import type { AssistantField, AssistantOutcome } from './assistants-api';
import { Controls, type StepProps } from './setup-steps';
import { controlId, isAutoKey, slugKey } from './words';

const TYPES: { value: AssistantField['type']; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'yes_no', label: 'Yes or no' },
  { value: 'choice', label: 'Choice' },
  { value: 'date', label: 'Date' },
  { value: 'rating', label: 'Rating from 1 to 5' },
];
const MODE = { must: 'Must ask', ask: 'Ask if there is time', only: 'Save it if they say it' } as const;
const FLAGS = [
  { value: '', label: 'None' },
  { value: 'callback_wanted', label: 'Call them back' },
  { value: 'follow_up', label: 'Follow up' },
];

export function QuestionsStep({ config: c, edit, canEdit, problems }: StepProps) {
  const setField = (i: number, patch: Partial<AssistantField>) =>
    edit((x) => ({ ...x, fields: x.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) }));
  // The goal is one of the results by its code: it follows the result when the code is renamed and goes when the result does.
  const setOutcome = (i: number, patch: Partial<AssistantOutcome>) =>
    edit((x) => ({
      ...x,
      outcomes: x.outcomes.map((o, j) => (j === i ? { ...o, ...patch } : o)),
      ...(patch.code !== undefined && x.goalOutcome === x.outcomes[i]?.code ? { goalOutcome: patch.code } : {}),
    }));
  const removeOutcome = (i: number) =>
    edit((x) => ({ ...x, outcomes: x.outcomes.filter((_, j) => j !== i), ...(x.goalOutcome === x.outcomes[i]?.code ? { goalOutcome: null } : {}) }));
  const goal = c.outcomes.some((o) => o.code === c.goalOutcome) ? (c.goalOutcome ?? '') : '';
  const addField = () =>
    edit((x) => ({
      ...x,
      fields: [...x.fields, { key: slugKey('', x.fields.map((f) => f.key), `question_${x.fields.length + 1}`), label: '', type: 'text', options: [], ask: true, required: false }],
    }));
  const addOutcome = () =>
    edit((x) => ({
      ...x,
      outcomes: [...x.outcomes, { code: slugKey('', x.outcomes.map((o) => o.code), `result_${x.outcomes.length + 1}`), label: '', when: '', flag: null }],
    }));

  return (
    <Controls canEdit={canEdit}>
      <div className="grid gap-3">
        <h3 className="m-0 text-label font-medium text-text">Questions to ask and answers to save</h3>
        <p className="m-0 text-meta text-text-3">
          Each answer is saved only when the person said it. Otherwise it stays empty.
        </p>
        {c.fields.length ? (
          <ol className="m-0 grid list-none gap-4 p-0">
            {c.fields.map((f, i) => (
              <li key={i} className="grid gap-3 rounded-card-sm border border-border p-4">
                <Field label={`Question ${i + 1}`} error={problems[`fields.${i}.label`]}>
                  <Textarea
                    id={controlId(`fields.${i}.label`)}
                    rows={2}
                    value={f.label}
                    placeholder="For example, will you be able to make it?"
                    onChange={(e) => {
                      const label = e.target.value;
                      setField(i, isAutoKey(f.key, 'question') ? { label, key: slugKey(label, c.fields.filter((_, j) => j !== i).map((g) => g.key), f.key) } : { label });
                    }}
                  />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Kind of answer">
                    <Select
                      value={f.type}
                      onChange={(e) => setField(i, { type: e.target.value as AssistantField['type'], ...(e.target.value === 'choice' && f.options.length < 2 ? { options: ['', ''] } : {}) })}
                    >
                      {TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="How important">
                    <Select
                      value={f.required ? 'must' : f.ask ? 'ask' : 'only'}
                      onChange={(e) => setField(i, { required: e.target.value === 'must', ask: e.target.value !== 'only' })}
                    >
                      {(Object.keys(MODE) as (keyof typeof MODE)[]).map((m) => (
                        <option key={m} value={m}>
                          {MODE[m]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                {f.type === 'choice' ? (
                  <Field label="The answers it may save" hint="One on each line, at least two.">
                    <Textarea rows={3} value={f.options.join('\n')} onChange={(e) => setField(i, { options: e.target.value.split('\n') })} />
                  </Field>
                ) : null}
                {canEdit ? (
                  <div className="flex justify-end">
                    <Button type="button" variant="tertiary" size="sm" onClick={() => edit((x) => ({ ...x, fields: x.fields.filter((_, j) => j !== i) }))}>
                      <X aria-hidden strokeWidth={1.5} />
                      Remove question {i + 1}
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="m-0 rounded-card-sm border border-dashed border-border-input px-4 py-5 text-center text-text-2">No questions. It will follow the goal and nothing else.</p>
        )}
        {canEdit ? (
          <div>
            <Button type="button" variant="secondary" size="sm" disabled={c.fields.length >= 15} onClick={addField}>
              <Plus aria-hidden strokeWidth={1.5} />
              Add question
            </Button>
            {c.fields.length >= 15 ? <span className="ml-3 text-meta text-text-3">That is the most it can ask: 15.</span> : null}
          </div>
        ) : null}
        {problems['fields'] ? <Alert kind="error">{problems['fields']}</Alert> : null}
        {c.fields.length ? (
          <details className="text-meta text-text-2">
            <summary className="w-fit cursor-pointer font-medium text-text">For your programmer</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {c.fields.map((f, i) => (
                <Field key={i} label={`Short name of question ${i + 1}`} hint="Made from the question. It names the saved answer in files and in the API.">
                  <Input value={f.key} maxLength={40} onChange={(e) => setField(i, { key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} />
                </Field>
              ))}
            </div>
          </details>
        ) : null}
      </div>

      <div className="grid gap-3 border-t border-border pt-5">
        <h3 id={controlId('outcomes')} tabIndex={-1} className="m-0 text-label font-medium text-text outline-offset-4">
          How a call can end
        </h3>
        <p className="m-0 text-meta text-text-3">Each call ends with one of these. Say in words when to pick each. “Tag the call” is a note for you to find it later.</p>
        <ol className="m-0 grid list-none gap-4 p-0">
          {c.outcomes.map((o, i) => (
            <li key={i} className="grid gap-3 rounded-card-sm border border-border p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={`Result ${i + 1}`} error={problems[`outcomes.${i}.label`]}>
                  <Input
                    id={controlId(`outcomes.${i}.label`)}
                    value={o.label}
                    placeholder="For example, Confirmed"
                    onChange={(e) => {
                      const label = e.target.value;
                      setOutcome(i, isAutoKey(o.code, 'result') ? { label, code: slugKey(label, c.outcomes.filter((_, j) => j !== i).map((p) => p.code), o.code) } : { label });
                    }}
                  />
                </Field>
                <Field label="Tag the call">
                  <Select value={o.flag ?? ''} onChange={(e) => setOutcome(i, { flag: e.target.value === '' ? null : (e.target.value as AssistantOutcome['flag']) })}>
                    {FLAGS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field label="When to pick it" error={problems[`outcomes.${i}.when`]}>
                <Input
                  id={controlId(`outcomes.${i}.when`)}
                  value={o.when}
                  placeholder="For example, they will come to the appointment."
                  onChange={(e) => setOutcome(i, { when: e.target.value })}
                />
              </Field>
              {canEdit && c.outcomes.length > 1 ? (
                <div className="flex justify-end">
                  <Button type="button" variant="tertiary" size="sm" onClick={() => removeOutcome(i)}>
                    <X aria-hidden strokeWidth={1.5} />
                    Remove result {i + 1}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
        {canEdit ? (
          <div>
            <Button type="button" variant="secondary" size="sm" disabled={c.outcomes.length >= 8} onClick={addOutcome}>
              <Plus aria-hidden strokeWidth={1.5} />
              Add result
            </Button>
            {c.outcomes.length >= 8 ? <span className="ml-3 text-meta text-text-3">That is the most: 8.</span> : null}
          </div>
        ) : null}
        {problems['outcomes'] ? <Alert kind="error">{problems['outcomes']}</Alert> : null}
        <Field label="Goal" hint="The result that counts as a success. Reports show the share of answered calls that end this way." className="max-w-sm">
          <Select value={goal} onChange={(e) => edit((x) => ({ ...x, goalOutcome: e.target.value || null }))}>
            <option value="">No goal</option>
            {c.outcomes.filter((o) => o.label.trim()).map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>

    </Controls>
  );
}
