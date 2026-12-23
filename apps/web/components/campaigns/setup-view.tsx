'use client';

import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Plus, Trash2 } from 'lucide-react';
import { getAssistant, listAssistants, sayOf } from '@/components/assistants/assistants-api';
import { contactsKey, isPickedList, listFields, listLists } from '@/components/contacts/api';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { StatusBadge } from '@/components/ui/state-tag';
import { call, getOrganizationSettings } from '@/lib/api';
import { useUnsavedChangesGuard } from '@/lib/drafts';
import { campaignKey, isStale, saveSettings, type Campaign, type Setting } from './api';
import { BeforeYouStart } from './before-you-start';
import { useReportStale } from './campaign-page';
import { ListPicker } from './list-picker';
import { PreviewCard } from './preview-card';
import { SetupCard } from './setup-card';
import {
  changes,
  dayInput,
  daysText,
  detailName,
  detailProblem,
  endOfDay,
  formOf,
  fromInput,
  hourLabel,
  lockedWhy,
  MAX_DETAILS,
  numberProblems,
  scheduleRange,
  staleName,
  toInput,
  usedDetails,
  WEEK,
  when,
  type Form,
} from './words';

type Can = (permission: string) => boolean;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Set up: who to call, what the assistant needs, when, limits and (when the company has its own) the calling number, each a card,
 * and beside them Save and "Before you start". Copies the assistant's Set up. Only the settings the server lists as editable can be
 * changed; the rest are shown with the reason they cannot.
 */
export function SetupView({ c, can }: { c: Campaign; can: Can }) {
  const [open, setOpen] = useState<string>('who');
  // Whatever the server holds changes (a save, someone else's save): the form starts again from it.
  return <SetupForm key={c.revision} c={c} can={can} open={open} setOpen={setOpen} />;
}

function SetupForm({ c, can, open, setOpen }: { c: Campaign; can: Can; open: string; setOpen: (id: string) => void }) {
  const queryClient = useQueryClient();
  const reportStale = useReportStale();
  const [f, setF] = useState<Form>(() => formOf(c));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Form>) => {
    setError(null);
    setF((x) => ({ ...x, ...patch }));
  };

  const diff = changes(c, f);
  const dirty = Object.keys(diff).length > 0;
  useUnsavedChangesGuard(dirty);
  const canEdit = can('campaigns.update');
  /** Why this setting cannot be changed now, or undefined when it can. */
  const why = (s: Setting): string | undefined => (!c.editable.includes(s) ? lockedWhy(c.state) : canEdit ? undefined : 'Someone who can edit campaigns will change this.');
  const off = (s: Setting) => why(s) !== undefined;
  const problem = detailProblem(f.rows);
  const bad = numberProblems(f);

  const assistants = useQuery({ queryKey: ['assistants', { archived: false }], queryFn: () => listAssistants(false), enabled: can('agents.read') });
  const lists = useQuery({ queryKey: [...contactsKey, 'lists'], queryFn: listLists, enabled: can('contacts.read') });
  const fields = useQuery({ queryKey: [...contactsKey, 'fields'], queryFn: listFields, enabled: can('contacts.read') });
  const assistant = useQuery({ queryKey: ['assistant', c.assistant?.id], queryFn: () => getAssistant(c.assistant!.id), enabled: Boolean(c.assistant) && can('agents.read'), staleTime: 10_000 });
  const hours = useQuery({ queryKey: ['organization-settings'], queryFn: getOrganizationSettings, enabled: can('organization.read') });
  const limits = useQuery({
    queryKey: ['organization-call-limits'],
    queryFn: () => call<{ callsPerDay: number; callsAtOnce: number }>('/backend/organization/call-limits'),
    enabled: can('usage.read'),
    retry: false,
  });

  const ws = hours.data?.callingHours ?? { startHour: 0, endHour: 24 };
  const config = assistant.data?.published?.configuration ?? assistant.data?.draft?.configuration;
  const used = config ? usedDetails([config.conversation.greeting, config.conversation.closing, config.conversation.instructions, config.identity.persona, config.purpose]) : [];
  const fieldKeys = new Set((fields.data?.items ?? []).map((x) => x.key.toLowerCase()));
  const valueOf = (key: string) => f.rows.find((r) => r.name.toLowerCase() === key)?.value ?? '';
  // Without Contacts access the saved details can't be listed: a detail with no campaign value is read as the people's own.
  const own = used.filter((k) => (can('contacts.read') ? !fieldKeys.has(k) : valueOf(k) !== ''));
  const fromPeople = used.filter((k) => !own.includes(k));
  const setValue = (key: string, value: string) =>
    set({ rows: f.rows.some((r) => r.name.toLowerCase() === key) ? f.rows.map((r) => (r.name.toLowerCase() === key ? { ...r, value } : r)) : [...f.rows, { name: key, value }] });
  const missing = own.filter((k) => !valueOf(k).trim());
  const extra = f.rows.map((r, i) => ({ r, i })).filter(({ r }) => !used.includes(r.name.toLowerCase()));

  // Without access to Contacts the lists can't be loaded: show the ones this campaign already holds.
  const seesLists = can('contacts.read');
  // The lists made by "Call these people" show only on the campaign made from them.
  const ownLists = (lists.data?.items ?? []).filter((l) => !isPickedList(l) || f.listIds.includes(l.id));
  const chosenLists = seesLists ? ownLists : c.lists;
  const leftOutLists = seesLists ? ownLists.filter((l) => !f.listIds.includes(l.id)) : c.leaveOut;

  const choices = (assistants.data?.agents ?? []).filter((a) => (a.status === 'published' && a.direction === 'outgoing') || a.id === f.agentId);

  async function save() {
    if (problem) return setError(problem);
    if (Object.keys(bad).length) {
      setOpen('limits');
      return setError('Some numbers under Limits need a change. They are marked there.');
    }
    setBusy(true);
    setError(null);
    try {
      const next = await saveSettings(c.id, c.revision, diff);
      queryClient.setQueryData(campaignKey(c.id), next);
      void queryClient.invalidateQueries({ queryKey: campaignKey(c.id) });
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      toast.success('Saved.');
    } catch (e) {
      if (isStale(e)) reportStale(staleName(e.serverMessage));
      else setError(sayOf(e, 'save the campaign'));
    } finally {
      setBusy(false);
    }
  }

  const card = (id: string) => ({ id, open: open === id, onToggle: () => setOpen(open === id ? '' : id) });
  const steps = c.callingNumber ? 5 : 4;
  const tag = (text: ReactNode, ok = true) => <StatusBadge tone={ok ? 'neutral' : 'warning'}>{text}</StatusBadge>;
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));
  const workspaceHours = ws.startHour === 0 && ws.endHour === 24 ? 'any hour' : `${hourLabel(ws.startHour)} to ${hourLabel(ws.endHour)}`;
  const hourOptions = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const startShown = f.startHour ?? ws.startHour;
  const endShown = f.endHour ?? ws.endHour;
  const range = scheduleRange(new Date());

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
      {/* While a save runs nothing can be typed: the form starts again from what was saved, and would drop it. */}
      <fieldset disabled={busy} aria-label="Campaign settings" className="m-0 min-w-0 space-y-6 border-0 p-0">
        {error ? <Alert kind="error">{error}</Alert> : null}

        <SetupCard
          {...card('who')}
          step={1}
          steps={steps}
          title="Who to call"
          description="The campaign’s name, the assistant that calls, and the lists of people."
          badge={tag(c.lists.length ? `${c.lists.map((l) => l.count).reduce((a, b) => a + b, 0).toLocaleString('en-IN')} in ${c.lists.length === 1 ? '1 list' : `${c.lists.length} lists`}` : 'No list yet', c.lists.length > 0)}
        >
          <div className="grid gap-5">
            <Field label="Name" hint={why('name')}>
              <Input value={f.name} maxLength={100} disabled={off('name')} onChange={(e) => set({ name: e.target.value })} />
            </Field>
            <Field label="Assistant" hint={why('agentId') ?? 'Only live assistants that call people are listed.'}>
              <Select value={f.agentId} disabled={off('agentId')} onChange={(e) => set({ agentId: e.target.value })}>
                {c.assistant && !choices.some((a) => a.id === c.assistant!.id) ? <option value={c.assistant.id}>{c.assistant.name}</option> : null}
                {choices.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </Field>
            <ListPicker
              legend="Call these lists"
              hint={why('listIds') ?? 'Everyone in these lists is called once, even if they are in more than one.'}
              lists={chosenLists}
              loading={lists.isPending && lists.fetchStatus !== 'idle'}
              chosen={f.listIds}
              disabled={off('listIds')}
              onChange={(id, on) => set({ listIds: toggle(f.listIds, id, on), leaveOutListIds: on ? f.leaveOutListIds.filter((x) => x !== id) : f.leaveOutListIds })}
            />
            {leftOutLists.length > 0 || f.leaveOutListIds.length > 0 ? (
              <details open={f.leaveOutListIds.length > 0} className="text-meta text-text-2">
                <summary className="w-fit cursor-pointer font-medium text-text">Leave some people out</summary>
                <div className="mt-3">
                <ListPicker
                  legend="Leave out"
                  hint={why('leaveOutListIds') ?? 'Never call people on these lists, even if they are on a list above.'}
                  empty={seesLists ? undefined : 'No list is left out.'}
                  lists={leftOutLists}
                  loading={lists.isPending && lists.fetchStatus !== 'idle'}
                  chosen={f.leaveOutListIds}
                  disabled={off('leaveOutListIds')}
                  onChange={(id, on) => set({ leaveOutListIds: toggle(f.leaveOutListIds, id, on), listIds: on ? f.listIds.filter((x) => x !== id) : f.listIds })}
                />
                </div>
              </details>
            ) : null}
            {c.actions.includes('preview') ? (
              <div className="grid gap-3 border-t border-border pt-5">
                <h3 className="m-0 text-md font-semibold text-text">Who will be called</h3>
                <PreviewCard c={c} can={can} unsaved={dirty} />
              </div>
            ) : null}
          </div>
        </SetupCard>

        <SetupCard
          {...card('needs')}
          step={2}
          steps={steps}
          title="What the assistant needs"
          description="Details about each person it says, like an order number, come from Contacts. Things that are the same for everyone, like today’s offer, you type here once."
          badge={tag(missing.length ? `${missing.length} to fill in` : 'Nothing to add', missing.length === 0)}
        >
          <div className="grid gap-5">
            {assistant.isPending && assistant.fetchStatus !== 'idle' ? <p className="m-0 text-text-2">Reading what the assistant says…</p> : null}
            {own.map((k) => (
              <Field key={k} label={`${detailName(k)}`} hint={why('details') ?? `The assistant says this, and no one in Contacts has it saved. Whatever you type is said to everyone.`}>
                <Input value={valueOf(k)} maxLength={500} disabled={off('details')} onChange={(e) => setValue(k, e.target.value)} />
              </Field>
            ))}
            {fromPeople.length ? (
              <p className="m-0 text-body text-text-2">
                {`${cap(fromPeople.map(detailName).join(', '))} ${fromPeople.length === 1 ? 'comes' : 'come'} from each person’s saved details. Anyone missing ${fromPeople.length === 1 ? 'it' : 'one'} is left out${c.actions.includes('preview') ? ', and the count above says how many' : ''}.`}
              </p>
            ) : null}
            {used.length === 0 && config ? <p className="m-0 text-body text-text-2">The assistant’s words need nothing from you. You can still add details below.</p> : null}
            <div className="grid gap-3">
              <h3 className="m-0 text-md font-semibold text-text">Your own details</h3>
              <p className="m-0 text-meta text-text-3">{`Up to ${MAX_DETAILS} details, each a name and a value. Use the same name the assistant’s words use, for example offer.`}</p>
              {extra.map(({ r, i }) => (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
                  <Field label="Name" className="max-sm:col-span-2">
                    <Input value={r.name} maxLength={40} disabled={off('details')} onChange={(e) => set({ rows: f.rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                  </Field>
                  <Field label="Value" className="max-sm:col-start-1">
                    <Input value={r.value} maxLength={500} disabled={off('details')} onChange={(e) => set({ rows: f.rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />
                  </Field>
                  <Button type="button" variant="tertiary" size="icon" aria-label={`Remove the detail ${r.name || 'row'}`} disabled={off('details')} onClick={() => set({ rows: f.rows.filter((_, j) => j !== i) })}>
                    <Trash2 aria-hidden strokeWidth={1.5} />
                  </Button>
                </div>
              ))}
              {problem ? <Alert kind="error">{problem}</Alert> : null}
              <div>
                <Button type="button" variant="secondary" size="sm" disabled={off('details') || f.rows.length >= MAX_DETAILS} onClick={() => set({ rows: [...f.rows, { name: '', value: '' }] })}>
                  <Plus aria-hidden strokeWidth={1.5} />
                  Add a detail
                </Button>
              </div>
            </div>
          </div>
        </SetupCard>

        <SetupCard
          {...card('when')}
          step={3}
          steps={steps}
          title="When"
          description="When it starts, and the days and hours it may call. It never calls outside your company’s calling hours."
          badge={tag(c.startedAt ? `Started ${when(c.startedAt)}` : f.startsAt ? when(f.startsAt) : f.endsAt ? 'Starts now' : 'Not scheduled')}
        >
          <div className="grid gap-5">
            <p className="m-0 text-meta text-text-3">Everyone on the list is called in the same days and hours. A call a set time before each person’s order, such as one day before, is not possible yet.</p>
            <div className="grid gap-2">
              <span id="when-start" className="text-label font-medium text-text">
                Start
              </span>
              <Segmented
                label="When to start"
                options={[
                  { value: 'now', label: 'When I press Start' },
                  { value: 'at', label: 'At a date and time' },
                ]}
                value={f.startsAt ? 'at' : 'now'}
                onValueChange={(v) => !off('startsAt') && set({ startsAt: v === 'now' ? null : fromInput(range.min) })}
              />
              {f.startsAt ? (
                <Field label="Date and time" hint={why('startsAt') ?? `${when(f.startsAt)}, India time. Up to 60 days ahead.`}>
                  <Input type="datetime-local" value={toInput(f.startsAt)} {...range} disabled={off('startsAt')} onChange={(e) => set({ startsAt: fromInput(e.target.value) })} />
                </Field>
              ) : off('startsAt') ? (
                <p className="m-0 text-meta text-text-3">{why('startsAt')}</p>
              ) : null}
            </div>
            <Field label="End date (optional)" hint={why('endsAt') ?? 'People not yet called by the end of this day are left out. India time.'}>
              <Input type="date" value={dayInput(f.endsAt)} disabled={off('endsAt')} onChange={(e) => set({ endsAt: endOfDay(e.target.value) })} />
            </Field>
            <fieldset className="m-0 grid gap-1 border-0 p-0" disabled={off('days')}>
              <legend className="mb-1 text-label font-medium text-text">Days</legend>
              <div className="flex flex-wrap gap-x-3">
                {WEEK.map((d) => (
                  <Checkbox key={d.value} label={d.label} checked={f.days.includes(d.value)} onChange={(e) => set({ days: toggle(f.days.map(String), String(d.value), e.target.checked).map(Number) })} />
                ))}
              </div>
              <p className="m-0 text-meta text-text-3">{why('days') ?? (f.days.length ? `Calls ${daysText(f.days)}.` : 'Choose at least one day.')}</p>
            </fieldset>
            <div className="grid gap-1.5">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="From">
                  <Select value={startShown} disabled={off('startHour')} onChange={(e) => set({ startHour: Number(e.target.value), endHour: endShown })}>
                    {hourOptions(ws.startHour, ws.endHour - 1).map((h) => (
                      <option key={h} value={h}>
                        {hourLabel(h)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Until">
                  <Select value={endShown} disabled={off('endHour')} onChange={(e) => set({ endHour: Number(e.target.value), startHour: startShown })}>
                    {hourOptions(ws.startHour + 1, ws.endHour).map((h) => (
                      <option key={h} value={h}>
                        {hourLabel(h)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <p className="m-0 text-meta text-text-3">{why('startHour') ?? `Your company calls ${workspaceHours === 'any hour' ? 'at any hour' : `between ${workspaceHours}`}, India time. You can narrow this, not widen it.`}</p>
            </div>
          </div>
        </SetupCard>

        <SetupCard
          {...card('limits')}
          step={4}
          steps={steps}
          title="Limits"
          description="How many people it phones at the same time, how many a day, how many more tries, and how many minutes it may use."
          badge={tag(`Phones ${c.callsAtOnce} at the same time`)}
        >
          <div className="grid items-start gap-5 sm:grid-cols-2">
            <Field label="Calls at the same time" error={bad.callsAtOnce} announce={false} hint={why('callsAtOnce') ?? (limits.data ? `Your company allows up to ${limits.data.callsAtOnce.toLocaleString('en-IN')} at the same time.` : 'It can’t be more than your company allows.')}>
              <Input type="number" inputMode="numeric" min={1} value={f.callsAtOnce} disabled={off('callsAtOnce')} onChange={(e) => set({ callsAtOnce: e.target.value })} />
            </Field>
            <Field label="Calls a day (optional)" error={bad.callsPerDay} announce={false} hint={why('callsPerDay') ?? (limits.data ? `Your company allows up to ${limits.data.callsPerDay.toLocaleString('en-IN')} a day. Leave empty to use that.` : 'Leave empty to use your company’s limit.')}>
              <Input type="number" inputMode="numeric" min={1} value={f.callsPerDay} disabled={off('callsPerDay')} onChange={(e) => set({ callsPerDay: e.target.value })} />
            </Field>
            <Field label="Extra tries" hint={why('extraTries') ?? 'How many more times to call someone who didn’t answer.'}>
              <Select value={f.extraTries} disabled={off('extraTries')} onChange={(e) => set({ extraTries: e.target.value })}>
                {[0, 1, 2, 3].map((n) => (
                  <option key={n} value={String(n)}>
                    {n === 0 ? 'None' : n === 1 ? '1 extra try' : `${n} extra tries`}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Minutes budget (optional)" error={bad.budgetMinutes} announce={false} hint={why('budgetMinutes') ?? 'It pauses when this many minutes are used. Calls already on the line can finish, so it may go a little over.'}>
              <Input type="number" inputMode="numeric" min={1} value={f.budgetMinutes} disabled={off('budgetMinutes')} onChange={(e) => set({ budgetMinutes: e.target.value })} />
            </Field>
          </div>
        </SetupCard>

        {c.callingNumber ? (
          <SetupCard
            {...card('number')}
            step={5}
            steps={steps}
            title="Calling number"
            description="The number people see when this campaign calls."
            badge={tag(f.callingNumberId ? c.callingNumber.number : 'Shared number')}
          >
            <div className="grid justify-items-start gap-3">
              <p className="m-0 text-body text-text">{f.callingNumberId ? `Calls go out from ${c.callingNumber.number}.` : 'Calls go out from HRVoice’s shared number. Save to switch.'}</p>
              {why('callingNumberId') ? <p className="m-0 text-meta text-text-3">{why('callingNumberId')}</p> : null}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={off('callingNumberId')}
                onClick={() => set({ callingNumberId: f.callingNumberId ? null : c.callingNumber!.id })}
              >
                {f.callingNumberId ? 'Use the shared number instead' : `Use ${c.callingNumber.number}`}
              </Button>
            </div>
          </SetupCard>
        ) : null}
      </fieldset>

      <aside aria-label="Save and checks" className="grid content-start gap-4 lg:sticky lg:top-6 lg:self-start">
        <section aria-labelledby="save-title" className="rounded-card border border-border bg-canvas p-5">
          <h2 id="save-title" className="m-0 text-title font-semibold text-text">
            {c.editable.length === 0 ? 'Nothing to change' : !canEdit ? 'Read only' : dirty ? 'You have changes' : 'Saved'}
          </h2>
          <p className="mb-0 mt-1 text-meta text-text-3">
            {c.editable.length === 0 ? lockedWhy(c.state) : !canEdit ? 'You can look at this campaign. Someone who can edit campaigns will change it.' : dirty ? 'Save them before you start.' : 'Everything here is saved.'}
          </p>
          {canEdit && c.editable.length > 0 ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="button" loading={busy} disabled={!dirty} onClick={() => void save()}>
                Save changes
              </Button>
              <Button type="button" variant="secondary" disabled={!dirty || busy} onClick={() => setF(formOf(c))}>
                Discard
              </Button>
            </div>
          ) : null}
        </section>
        {c.actions.includes('start') ? (
          <BeforeYouStart
            c={c}
            can={can}
            onOpen={(id) => {
              setOpen(id);
              window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
            }}
          />
        ) : null}
      </aside>
    </div>
  );
}
