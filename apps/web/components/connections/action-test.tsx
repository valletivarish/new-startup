'use client';

/**
 * Test an action: sample values for each input, a warning before a change is really sent (nothing is sent until they
 * confirm), then what was sent (secret hidden), what came back, what the assistant will see, the time, or one plain reason.
 * Used inside the action form and from a row's Test button. It always runs a saved action: `resolve` saves first when needed.
 */

import { useState } from 'react';
import { CircleCheck, CircleX, FlaskConical } from 'lucide-react';
import { sayOf } from '@/components/assistants/assistants-api';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { ApiClientError } from '@/lib/errors';
import { testAction, type ActionInput, type ActionTestResult } from './api';
import { isBuiltIn } from './words';

const SAMPLE_CALLER = '+91 98100 00900';

export function ActionTestPanel({
  inputs,
  uses,
  kind,
  needsSave,
  resolve,
}: {
  /** The inputs the assistant chooses (the ones the system fills are not asked for). */
  inputs: ActionInput[];
  /** The address or inputs use the caller's number: ask for a sample of it. */
  uses: boolean;
  kind: 'read' | 'write';
  /** There are changes (or nothing saved yet) that Test saves first. */
  needsSave: boolean;
  resolve: () => Promise<{ id: string } | null>;
}) {
  const asked = inputs.filter((i) => !isBuiltIn(i.name));
  const [values, setValues] = useState<Record<string, string>>({});
  const [caller, setCaller] = useState(SAMPLE_CALLER);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<ActionTestResult | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  async function run(confirmed: boolean) {
    const need: Record<string, string> = {};
    for (const i of asked) if (i.required && !values[i.name]?.trim()) need[i.name] = 'Type a sample value to test with.';
    setMissing(need);
    if (Object.keys(need).length) return;
    setBusy(true);
    setProblem(null);
    setResult(null);
    try {
      const saved = await resolve();
      if (!saved) return;
      const sent: Record<string, string | number | boolean> = {};
      for (const i of asked) {
        const v = values[i.name]?.trim();
        if (!v) continue;
        sent[i.name] = i.type === 'number' ? Number(v) : i.type === 'yes_no' ? v === 'yes' : v;
      }
      const r = await testAction(saved.id, { inputs: sent, ...(uses ? { callerNumber: caller.trim() } : {}), ...(confirmed ? { confirmed: true } : {}) });
      if (r.needsConfirmation) setWarning(r.warning ?? 'This will really send the change to your system.');
      else setResult(r);
    } catch (e) {
      setProblem(e instanceof ApiClientError && e.status === 422 ? e.serverMessage || sayOf(e, 'run the test') : sayOf(e, 'run the test'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="test-head" className="grid gap-4 rounded-card border border-border bg-subtle p-4">
      <div>
        <h3 id="test-head" className="m-0 text-body font-semibold text-text">
          Try it
        </h3>
        <p className="mb-0 mt-1 text-meta text-text-3">
          {kind === 'write' ? 'Type a sample for each input. You are asked to confirm before the change is sent to your system.' : 'Type a sample for each input and see what your system answers.'}
        </p>
      </div>
      {asked.length || uses ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {asked.map((i) => (
            <Field key={i.name} label={`Sample for “${i.name || 'this input'}”`} hint={i.description || undefined} error={missing[i.name]}>
              {i.type === 'yes_no' ? (
                <Select value={values[i.name] ?? ''} onChange={(e) => setValues({ ...values, [i.name]: e.target.value })}>
                  <option value="">Choose</option>
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </Select>
              ) : i.type === 'choice' ? (
                <Select value={values[i.name] ?? ''} onChange={(e) => setValues({ ...values, [i.name]: e.target.value })}>
                  <option value="">Choose</option>
                  {i.choices.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  type={i.type === 'number' ? 'number' : 'text'}
                  inputMode={i.type === 'number' ? 'decimal' : undefined}
                  value={values[i.name] ?? ''}
                  onChange={(e) => setValues({ ...values, [i.name]: e.target.value })}
                />
              )}
            </Field>
          ))}
          {uses ? (
            <Field label="Sample caller’s number" hint="On a call, the system fills this in.">
              <Input value={caller} onChange={(e) => setCaller(e.target.value)} />
            </Field>
          ) : null}
        </div>
      ) : (
        <p className="m-0 text-text-2">This action asks for nothing, so there is nothing to type.</p>
      )}
      <div>
        <Button type="button" variant="secondary" loading={busy} onClick={() => void run(false)}>
          <FlaskConical aria-hidden strokeWidth={1.5} />
          {needsSave ? 'Save and test' : 'Test'}
        </Button>
        {needsSave ? <span className="ml-3 text-meta text-text-3">Your changes are saved first.</span> : null}
      </div>
      {problem ? <Alert kind="error">{problem}</Alert> : null}
      {result ? <TestResult r={result} /> : null}
      <ConfirmDialog
        open={warning !== null}
        onOpenChange={(o) => !o && !busy && setWarning(null)}
        tone="real-world"
        title="Send this change for real?"
        body={warning}
        confirmLabel="Send the change"
        cancelLabel="Don’t send"
        busy={busy}
        onConfirm={() => {
          setWarning(null);
          void run(true);
        }}
      />
    </section>
  );
}

function TestResult({ r }: { r: ActionTestResult }) {
  return (
    <div className="grid gap-3" aria-live="polite">
      <Alert kind={r.ok ? 'success' : 'error'} title={r.ok ? 'It worked' : 'It did not work'}>
        {r.ok ? `Your system answered${r.ms !== undefined ? ` in ${r.ms} ms` : ''}.` : (r.reason ?? 'Your system could not be reached.')}
        {!r.ok && r.ms !== undefined ? ` It took ${r.ms} ms.` : ''}
      </Alert>
      {r.sent ? (
        <Block title="What was sent">
          <p className="m-0 [overflow-wrap:anywhere]">
            <strong>{r.sent.method}</strong> {r.sent.url}
          </p>
          <details className="mt-2">
            <summary className="cursor-pointer text-meta text-text-3">More detail</summary>
            <dl className="m-0 mt-2 grid gap-1">
              {Object.entries(r.sent.headers).map(([k, v]) => (
                <div key={k} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-2 text-meta">
                  <dt className="text-text-3 [overflow-wrap:anywhere]">{k}</dt>
                  <dd className="m-0 font-mono [overflow-wrap:anywhere]">{v}</dd>
                </div>
              ))}
            </dl>
          </details>
          {r.sent.body ? <Pre text={r.sent.body} /> : null}
        </Block>
      ) : null}
      <Block title="What came back">
        <p className="m-0 flex flex-wrap items-center gap-2">
          {r.status ? (
            <>
              {r.ok ? <CircleCheck className="size-4 text-status-success-text" aria-hidden /> : <CircleX className="size-4 text-status-danger-text" aria-hidden />}
              Code {r.status}
            </>
          ) : (
            'Nothing came back.'
          )}
        </p>
        {r.reply ? <Pre text={r.reply} /> : null}
      </Block>
      {r.ok ? (
        <Block title="What the assistant will see">
          {r.assistantSees ? <Pre text={r.assistantSees} /> : <p className="m-0 text-text-2">Nothing: the reply was empty.</p>}
        </Block>
      ) : null}
    </div>
  );
}

const Block = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="grid gap-1.5 rounded-input border border-border bg-canvas p-3">
    <h4 className="m-0 text-label font-medium text-text">{title}</h4>
    {children}
  </div>
);
const Pre = ({ text }: { text: string }) => (
  <pre className="m-0 mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-input bg-subtle p-2 font-mono text-meta text-text-2 [overflow-wrap:anywhere]">{text}</pre>
);
