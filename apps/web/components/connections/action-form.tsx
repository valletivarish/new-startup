'use client';

/**
 * Add or edit an action, in the order a person thinks: what it is for, look up or change, the web address, the inputs, how to
 * sign in, then "More settings" (closed). Every message from the server lands beside its field. The name is made from what they
 * type ("Find order" gives find_order) and shown as a detail. What they typed is kept until they save or choose to discard it.
 */

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Plus, X } from 'lucide-react';
import { sayOf } from '@/components/assistants/assistants-api';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { GuardedDialog } from './guarded-dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { ApiClientError } from '@/lib/errors';
import { ActionTestPanel } from './action-test';
import {
  ACTIONS_KEY,
  SECRETS_KEY,
  createAction,
  listSecrets,
  updateAction,
  type ActionBody,
  type InputType,
  type WebAction,
} from './api';
import { NOT_SET_UP_TEXT, SecretForm, useSecretsNotSetUp } from './secrets-part';
import { bodyOf, draftOf, newInput, type Draft, type DraftInput } from './action-draft';
import { ActionMoreSettings } from './action-more';
import { BUILT_IN, INPUT_TYPE_LABEL, KIND_LABEL, builtInLabel, isBuiltIn, missingInputs, nameFromText, plainName, placeholdersIn } from './words';

const NAME_RULE = 'Use English letters or numbers in the name, starting with a letter.';
const MORE = /^(method|headers|timeoutSeconds|tries|retryWrites|keepFields|failureLine|confirmFirst)/;
const PLACES = /^(name|description|url|inputs|access|headers|method|timeoutSeconds|tries|retryWrites|keepFields|failureLine|confirmFirst)/;

export function ActionDialog({ action, canTest, onClose }: { action: WebAction | 'new'; canTest: boolean; onClose: () => void }) {
  return (
    <GuardedDialog className="w-[min(46rem,calc(100vw-2rem))]" onClose={onClose}>
      {({ onDirty, onCancel }) => <ActionForm initial={action === 'new' ? null : action} canTest={canTest} onDirty={onDirty} onClose={onClose} onCancel={onCancel} />}
    </GuardedDialog>
  );
}

function ActionForm({ initial, canTest, onDirty, onClose, onCancel }: { initial: WebAction | null; canTest: boolean; onDirty: (d: boolean) => void; onClose: () => void; onCancel: () => void }) {
  const queryClient = useQueryClient();
  const secretsQuery = useQuery({ queryKey: SECRETS_KEY, queryFn: listSecrets });
  const secrets = secretsQuery.data?.secrets ?? [];
  const notSetUp = useSecretsNotSetUp();
  // After the first save a new action is a saved one: Test and later saves work on it.
  const [saved, setSaved] = useState<WebAction | null>(initial);
  const [d, setD] = useState<Draft>(() => draftOf(initial));
  const [base, setBase] = useState(() => JSON.stringify(draftOf(initial)));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [addingSecret, setAddingSecret] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  // The dialog is taller than the screen: take the person to the first thing that needs fixing.
  useEffect(() => {
    if (Object.keys(errors).length) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const changed = JSON.stringify(d) !== base;
  const name = !saved || d.labelEdited ? nameFromText(d.label) : saved.name;
  const missing = useMemo(() => missingInputs(d.url, d.inputs), [d.url, d.inputs]);
  const usesCaller = placeholdersIn(d.url).includes('callerNumber') || d.inputs.some((i) => i.name === 'callerNumber');
  const secret = secrets.find((s) => s.id === d.secretId);

  const patch = (p: Partial<Draft>) => {
    const next = { ...d, ...p };
    setD(next);
    setErrors({});
    setGeneral([]);
    onDirty(JSON.stringify(next) !== base);
  };
  const setInput = (n: number, p: Partial<DraftInput>) => patch({ inputs: d.inputs.map((x, i) => (i === n ? { ...x, ...p } : x)) });
  const err = (path: string) => errors[path];

  function chooseKind(kind: Draft['kind']) {
    patch(
      kind === 'write'
        ? { kind, method: 'POST', tries: 1, retryWrites: false, confirmFirst: true }
        : { kind, method: 'GET', tries: 2, retryWrites: false, confirmFirst: false },
    );
  }

  /** Saves the form. Returns the saved action, or null with the reasons shown beside their fields. */
  async function save(): Promise<WebAction | null> {
    const own: Record<string, string> = {};
    if (!name) own.name = NAME_RULE;
    if (!d.description.trim()) own.description = 'Say what it does and when the assistant should use it.';
    if (!d.url.trim()) own.url = 'Type the web address of your system.';
    if (Object.keys(own).length) {
      setErrors(own);
      setGeneral([]);
      return null;
    }
    setBusy(true);
    try {
      const body = bodyOf(d, secrets, saved);
      const made = saved ? await updateAction(saved.id, body) : await createAction(body);
      setSaved(made);
      setBase(JSON.stringify(d));
      onDirty(false);
      setErrors({});
      setGeneral([]);
      void queryClient.invalidateQueries({ queryKey: ACTIONS_KEY });
      void queryClient.invalidateQueries({ queryKey: SECRETS_KEY });
      return made;
    } catch (e) {
      const fields = e instanceof ApiClientError ? e.fieldErrors : [];
      if (fields.length) {
        const place: Record<string, string> = {};
        const rest: string[] = [];
        for (const f of fields) {
          if (PLACES.test(f.field)) {
            const was = place[f.field];
            place[f.field] = !was ? f.message : was.includes(f.message) ? was : `${was} ${f.message}`;
          } else rest.push(f.message);
        }
        setErrors(place);
        setGeneral(rest);
        if (Object.keys(place).some((k) => MORE.test(k))) setMore(true);
      } else setGeneral([sayOf(e, 'save the action')]);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const made = await save();
    if (made) {
      toast.success(initial ? 'Action saved.' : 'Action added. Add it to an assistant to use it.');
      onClose();
    }
  }

  const writing = d.kind === 'write';
  const methods: ActionBody['method'][] = writing ? ['POST', 'PUT', 'PATCH', 'DELETE'] : ['GET'];
  return (
    <form ref={formRef} noValidate onSubmit={(e) => void submit(e)} className="grid gap-6">
      <DialogHeader>
        <DialogTitle>{saved ? `Edit “${plainName(saved.name)}”` : 'Add an action'}</DialogTitle>
        <DialogDescription>An action lets the assistant look something up or change something in your own system during a call.</DialogDescription>
      </DialogHeader>

      <fieldset className="m-0 grid gap-4 border-0 p-0">
        <legend className="mb-2 p-0 text-title font-semibold text-text">What it is for</legend>
        <Field label="Name" error={err('name')} hint={name ? <>The assistant knows it as <code className="font-mono">{name}</code>.</> : d.label.trim() ? NAME_RULE : 'For example: Find order.'}>
          <Input value={d.label} maxLength={60} autoComplete="off" onChange={(e) => patch({ label: e.target.value, labelEdited: true })} />
        </Field>
        <Field label="When should the assistant use it" error={err('description')} hint="Say what it does and when. For example: Looks up an order by its number when the caller asks where it is.">
          <Textarea rows={3} maxLength={300} value={d.description} onChange={(e) => patch({ description: e.target.value })} />
        </Field>
        <div className="grid gap-1.5">
          <span aria-hidden className="text-label font-medium text-text">
            What it does
          </span>
          <Segmented label="What it does" value={d.kind} onValueChange={chooseKind} options={[{ value: 'read', label: KIND_LABEL.read }, { value: 'write', label: KIND_LABEL.write }]} />
          <p className="m-0 text-meta text-text-3">{writing ? 'It changes something in your system, like confirming an order. The assistant reads the details back and waits for a yes first.' : 'It only reads from your system, like the status of an order.'}</p>
        </div>
      </fieldset>

      <fieldset className="m-0 grid gap-4 border-0 p-0">
        <legend className="mb-2 p-0 text-title font-semibold text-text">Where it goes</legend>
        <Field label="Web address" error={err('url')} hint="It starts with https://. Put a name in braces where a value goes, like https://shop.example.com/orders/{orderNumber}.">
          <Input value={d.url} maxLength={2000} autoComplete="off" spellCheck={false} onChange={(e) => patch({ url: e.target.value })} />
        </Field>
        {missing.map((m) => (
          <Alert
            key={m}
            kind="info"
            action={
              d.inputs.length < 10 ? (
                <Button type="button" variant="secondary" size="sm" onClick={() => patch({ inputs: [...d.inputs, newInput(m)] })}>
                  Add “{m}”
                </Button>
              ) : undefined
            }
          >
            The address has {'{'}
            {m}
            {'}'}, which is not one of the inputs yet.
          </Alert>
        ))}
      </fieldset>

      <fieldset className="m-0 grid gap-3 border-0 p-0">
        <legend className="mb-1 p-0 text-title font-semibold text-text">What it needs to know</legend>
        <p className="m-0 text-meta text-text-3">The assistant asks the caller for each input and puts it in the address, or sends it to your system. Up to 10.</p>
        {d.inputs.length === 0 ? <p className="m-0 text-text-2">No inputs. It runs without asking for anything.</p> : null}
        {d.inputs.map((i, n) =>
          isBuiltIn(i.name) ? (
            <div key={n} className="flex items-center justify-between gap-3 rounded-input border border-border bg-subtle px-3 py-2">
              <p className="m-0 text-body text-text">
                <strong>{builtInLabel(i.name)}</strong> <span className="text-text-3">· the system fills this in. The assistant is never asked.</span>
              </p>
              <Button type="button" variant="tertiary" size="sm" onClick={() => patch({ inputs: d.inputs.filter((_, j) => j !== n) })} aria-label={`Remove ${builtInLabel(i.name)}`}>
                <X aria-hidden strokeWidth={1.5} />
              </Button>
            </div>
          ) : (
            <div key={n} className="grid gap-3 rounded-input border border-border p-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Name" error={err(`inputs.${n}.name`)} hint="Letters, numbers and underscores, no spaces. It is what sits inside the braces.">
                  <Input value={i.name} maxLength={40} autoComplete="off" spellCheck={false} onChange={(e) => setInput(n, { name: e.target.value })} />
                </Field>
                <Field label="What to ask for" error={err(`inputs.${n}.description`)} hint="In the caller’s words, like “the order number”.">
                  <Input value={i.description} maxLength={200} onChange={(e) => setInput(n, { description: e.target.value })} />
                </Field>
                <Field label="Kind">
                  <Select value={i.type} onChange={(e) => setInput(n, { type: e.target.value as InputType })}>
                    {(Object.keys(INPUT_TYPE_LABEL) as InputType[]).map((t) => (
                      <option key={t} value={t}>
                        {INPUT_TYPE_LABEL[t]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="self-end">
                  <Checkbox label="The caller must give this" checked={i.required} onChange={(e) => setInput(n, { required: e.target.checked })} />
                </div>
              </div>
              {i.type === 'choice' ? (
                <Field label="The choices" error={err(`inputs.${n}.choices`)} hint="One on each line. At least two.">
                  <Textarea rows={3} value={i.choicesText} onChange={(e) => setInput(n, { choicesText: e.target.value })} />
                </Field>
              ) : null}
              <div className="flex justify-end">
                <Button type="button" variant="tertiary" size="sm" onClick={() => patch({ inputs: d.inputs.filter((_, j) => j !== n) })}>
                  <X aria-hidden strokeWidth={1.5} />
                  Remove “{i.name || `input ${n + 1}`}”
                </Button>
              </div>
            </div>
          ),
        )}
        {err('inputs') ? <p role="alert" className="m-0 text-meta text-status-danger-text">{err('inputs')}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" disabled={d.inputs.length >= 10} onClick={() => patch({ inputs: [...d.inputs, newInput()] })}>
            <Plus aria-hidden strokeWidth={1.5} />
            Add an input
          </Button>
          {BUILT_IN.map((b) => (
            <Button key={b.name} type="button" variant="secondary" size="sm" disabled={d.inputs.length >= 10 || d.inputs.some((i) => i.name === b.name)} onClick={() => patch({ inputs: [...d.inputs, newInput(b.name)] })}>
              <Plus aria-hidden strokeWidth={1.5} />
              Add {b.label.toLowerCase()}
            </Button>
          ))}
        </div>
      </fieldset>

      <fieldset className="m-0 grid gap-4 border-0 p-0">
        <legend className="mb-2 p-0 text-title font-semibold text-text">How to sign in</legend>
        <Field label="Sign in with" error={err('access.secretId')} hint={notSetUp ? NOT_SET_UP_TEXT : 'Your system may ask for a password or token. Choose one you saved, or leave it as none.'}>
          <Select value={d.secretId} onChange={(e) => patch({ secretId: e.target.value })}>
            <option value="">No sign-in needed</option>
            {secrets.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        {secret?.kind === 'header' ? (
          <Field label="Header it goes in" error={err('access.headerName')} hint="The name your system reads the value from, like X-Api-Key.">
            <Input value={d.headerName} maxLength={60} autoComplete="off" spellCheck={false} onChange={(e) => patch({ headerName: e.target.value })} />
          </Field>
        ) : null}
        {!notSetUp ? (
          <div>
            <Button type="button" variant="secondary" size="sm" onClick={() => setAddingSecret(true)}>
              <Plus aria-hidden strokeWidth={1.5} />
              Add a secret
            </Button>
          </div>
        ) : null}
      </fieldset>

      <ActionMoreSettings d={d} patch={patch} err={err} more={more} setMore={setMore} writing={writing} methods={methods} />

      {canTest ? (
        <ActionTestPanel
          inputs={bodyOf(d, secrets, saved).inputs}
          uses={usesCaller}
          kind={d.kind}
          needsSave={!saved || changed}
          resolve={async () => (!saved || changed ? await save() : saved)}
        />
      ) : null}

      {general.map((g) => (
        <Alert key={g} kind="error">
          {g}
        </Alert>
      ))}
      {Object.keys(errors).length ? <p role="alert" className="m-0 text-meta text-status-danger-text">Some things need fixing. They are marked above.</p> : null}
      <DialogFooter>
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
          {saved && !changed ? 'Close' : 'Cancel'}
        </Button>
        <Button type="submit" loading={busy} disabled={Boolean(saved) && !changed}>
          {saved ? 'Save changes' : 'Add action'}
        </Button>
      </DialogFooter>

      {addingSecret ? (
        <GuardedDialog onClose={() => setAddingSecret(false)}>
          {(g) => <SecretForm secret={null} onDone={() => setAddingSecret(false)} onCreated={(s) => patch({ secretId: s.id })} {...g} />}
        </GuardedDialog>
      ) : null}
    </form>
  );
}
