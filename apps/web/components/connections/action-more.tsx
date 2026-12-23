'use client';

import { ChevronRight, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/components/ui/cn';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import type { Draft } from './action-draft';
import type { ActionBody } from './api';

/** "More settings", closed until opened: method, fixed headers, time limit, tries, what to keep, the failure line, confirming first. */
export function ActionMoreSettings({
  d,
  patch,
  err,
  more,
  setMore,
  writing,
  methods,
}: {
  d: Draft;
  patch: (p: Partial<Draft>) => void;
  err: (path: string) => string | undefined;
  more: boolean;
  setMore: (f: (m: boolean) => boolean) => void;
  writing: boolean;
  methods: ActionBody['method'][];
}) {
  return (
      <section className="grid gap-4 rounded-card border border-border p-4">
        <h3 className="m-0 text-body font-semibold text-text">
          <button type="button" aria-expanded={more} aria-controls="more-settings" onClick={() => setMore((m) => !m)} className="flex w-full items-center gap-2 text-left">
            <ChevronRight aria-hidden strokeWidth={1.5} className={cn('size-4 text-text-3 transition-transform duration-fast', more && 'rotate-90')} />
            More settings
          </button>
        </h3>
        {/* Hidden, not removed, so what was typed here stays while it is closed. */}
        <div id="more-settings" hidden={!more}>
         <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Method" error={err('method')} hint={writing ? undefined : 'Looking something up reads only.'}>
              <Select value={d.method} disabled={methods.length === 1} onChange={(e) => patch({ method: e.target.value as Draft['method'] })}>
                {methods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Time limit" error={err('timeoutSeconds')}>
              <Select value={d.timeoutSeconds} onChange={(e) => patch({ timeoutSeconds: Number(e.target.value) })}>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((s) => (
                  <option key={s} value={s}>
                    {s} {s === 1 ? 'second' : 'seconds'}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Tries" error={err('tries')}>
              <Select value={d.tries} disabled={writing && !d.retryWrites} onChange={(e) => patch({ tries: Number(e.target.value) })}>
                {[1, 2, 3].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {writing ? (
            <Checkbox
              label="My system ignores repeated requests"
              checked={d.retryWrites}
              onChange={(e) => patch({ retryWrites: e.target.checked, tries: e.target.checked ? d.tries : 1 })}
            />
          ) : null}
          {writing ? <p className="m-0 -mt-2 text-meta text-text-3">Tick this only if sending the same change twice does no harm. Then a change that fails is tried again. Otherwise it is tried once.</p> : null}
          <div className="grid gap-2">
            <span className="text-label font-medium text-text">Fixed headers</span>
            <p className="m-0 text-meta text-text-3">Extra details sent with every request, like a version. Up to 5. Use “How to sign in” for passwords.</p>
            {d.headers.map((h, n) => (
              <div key={n} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-start gap-2">
                <Field label={`Header ${n + 1} name`} error={err(`headers.${n}.name`)}>
                  <Input value={h.name} maxLength={60} autoComplete="off" onChange={(e) => patch({ headers: d.headers.map((x, j) => (j === n ? { ...x, name: e.target.value } : x)) })} />
                </Field>
                <Field label={`Header ${n + 1} value`} error={err(`headers.${n}.value`)}>
                  <Input value={h.value} maxLength={300} autoComplete="off" onChange={(e) => patch({ headers: d.headers.map((x, j) => (j === n ? { ...x, value: e.target.value } : x)) })} />
                </Field>
                <Button type="button" variant="tertiary" size="sm" className="mt-7" aria-label={`Remove header ${n + 1}`} onClick={() => patch({ headers: d.headers.filter((_, j) => j !== n) })}>
                  <X aria-hidden strokeWidth={1.5} />
                </Button>
              </div>
            ))}
            <div>
              <Button type="button" variant="secondary" size="sm" disabled={d.headers.length >= 5} onClick={() => patch({ headers: [...d.headers, { name: '', value: '' }] })}>
                <Plus aria-hidden strokeWidth={1.5} />
                Add a header
              </Button>
            </div>
          </div>
          <Field label="Which parts of the reply to keep" error={err('keepFields')} hint="One on each line, like status or items.0.name. The assistant sees only these. Leave empty to give it the whole reply, cut to 2,000 characters.">
            <Textarea rows={3} value={d.keepText} spellCheck={false} onChange={(e) => patch({ keepText: e.target.value })} />
          </Field>
          <Field label="What to say when it does not work" error={err('failureLine')} hint="Leave empty to use: “I couldn’t check that just now. I’ll take your details so someone can follow up.”">
            <Input value={d.failureLine} maxLength={200} onChange={(e) => patch({ failureLine: e.target.value })} />
          </Field>
          <div className="grid gap-2">
            <Checkbox label="Ask the caller to confirm first" checked={d.confirmFirst} onChange={(e) => patch({ confirmFirst: e.target.checked })} />
            <p className="m-0 -mt-2 text-meta text-text-3">The assistant reads the details back and waits for a yes before it runs.</p>
            {writing && !d.confirmFirst ? (
              <Alert kind="warning" title="This changes your system without asking">
                The assistant will change your system as soon as it understands the request, without reading the details back. A misheard order number could change the wrong order.
              </Alert>
            ) : null}
          </div>
         </div>
        </div>
      </section>

  );
}
