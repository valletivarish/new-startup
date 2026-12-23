'use client';

/**
 * Settings, Calling: "Who answers this number" for each of the company's own numbers (04 F5).
 * Rules in order, the first that fits takes the call; "At all other times" is today's choice.
 * The whole list is saved at once.
 */

import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { IconButton } from '@/components/ui/icon-button';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { listAgents } from '@/lib/api';
import { messageText, toUserMessage } from '@/lib/errors';
import { usePermissions } from '@/lib/use-me';
import { listLists } from '@/components/contacts/api';
import { SettingsCard } from '@/components/settings/sections';
import { getRules, listNumbers, saveRules, type CallingNumber } from './api';
import {
  DAY_NAMES,
  WEEK_ORDER,
  ZONES,
  minuteFromTime,
  ruleSentence,
  timeFromMinute,
  unreachable,
  unreachableWords,
  type Rule,
} from './rules-words';

/** What a rule says, without the ids the server gives it, so a stored list can be compared with another. */
const ruleKeys = (rules: Rule[]) => rules.map(({ days, fromMinute, toMinute, timeZone, listId, action, agentId, personNumber }) => [days, fromMinute, toMinute, timeZone, listId, action, agentId, personNumber]);

const NEW_RULE: Rule = { days: null, fromMinute: 1200, toMinute: 540, timeZone: null, listId: null, action: 'assistant', agentId: null, personNumber: null };

export function WhoAnswers({ canEdit }: { canEdit: boolean }) {
  const numbers = useQuery({ queryKey: ['calling-numbers'], queryFn: listNumbers });
  const agents = useQuery({ queryKey: ['calling-agents'], queryFn: listAgents });
  // Reading lists is its own permission: without it the names are not asked for, and a rule says "a saved list".
  const mayReadLists = usePermissions().can('contacts.read');
  const lists = useQuery({ queryKey: ['calling-lists'], queryFn: listLists, enabled: mayReadLists });
  // No numbers of its own, or no way to tell: nothing is shown, as before.
  if (!numbers.data) {
    if (!numbers.isError) return <Skeleton className="h-24 w-full" />;
    return (
      <Alert kind="error" title="Couldn’t load your numbers" action={<Button variant="secondary" size="sm" loading={numbers.isFetching} onClick={() => void numbers.refetch()}>Retry</Button>}>
        {toUserMessage(numbers.error).detail}
      </Alert>
    );
  }
  if (numbers.data.numbers.length === 0) return null;
  return (
    <>
      {numbers.data.numbers.map((n) => (
        <NumberRules
          key={n.id}
          number={n}
          canEdit={canEdit}
          handover={numbers.data.handoverAvailable}
          agents={(agents.data?.agents ?? []).filter((a) => a.status !== 'archived').map((a) => ({ id: a.id, name: a.name, published: a.status === 'published' }))}
          lists={(lists.data?.items ?? []).map((l) => ({ id: l.id, name: l.name }))}
          listsKnown={mayReadLists && !lists.isError}
        />
      ))}
    </>
  );
}

interface Pick {
  id: string;
  name: string;
}

function NumberRules({
  number,
  canEdit,
  handover,
  agents,
  lists,
  listsKnown,
}: {
  number: CallingNumber;
  canEdit: boolean;
  handover: boolean;
  agents: (Pick & { published: boolean })[];
  lists: Pick[];
  listsKnown: boolean;
}) {
  const queryClient = useQueryClient();
  const key = ['calling-rules', number.id];
  const stored = useQuery({ queryKey: key, queryFn: () => getRules(number.id) });
  const [draft, setDraft] = useState<Rule[] | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rules: Rule[] = draft ?? stored.data?.rules ?? [];
  const name = (list: Pick[]) => (id: string | null) => list.find((x) => x.id === id)?.name ?? 'A removed one';
  const names = { agent: (id: string | null) => (id ? name(agents)(id) : 'No assistant'), list: listsKnown ? name(lists) : () => 'a saved list' };
  const never = unreachable(rules);
  const change = (next: Rule[]) => {
    setDraft(next);
    setError(null);
  };
  const edit = (i: number, patch: Partial<Rule>) => change(rules.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const move = (i: number, by: -1 | 1) => {
    const next = [...rules];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    change(next);
    setEditing((e) => (e === i ? i + by : e === i + by ? i : e));
  };
  const otherwise = agents.find((a) => a.id === number.agentId)?.name;

  function problem(r: Rule): string | null {
    if (r.days && r.days.length === 0) return 'Choose at least one day.';
    if (r.fromMinute !== null && (r.toMinute === null || r.fromMinute === r.toMinute)) return 'Choose an end time that is not the start time, or choose all day.';
    if (r.action === 'assistant' && !r.agentId) return 'Choose the assistant that answers.';
    if (r.action === 'person' && !/^\+?[\d\s]{8,}$/.test(r.personNumber ?? '')) return 'Type the full phone number, like +91 98765 43210.';
    return null;
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const at = rules.findIndex((r) => problem(r));
    if (at >= 0) {
      setEditing(at);
      setError(`Rule ${at + 1}: ${problem(rules[at]!)}`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Two tabs, or two people: a save replaces the whole list, so look first at what is stored now.
      const latest = await getRules(number.id);
      if (JSON.stringify(ruleKeys(latest.rules)) !== JSON.stringify(ruleKeys(stored.data?.rules ?? []))) {
        queryClient.setQueryData(key, latest);
        setError('These rules were changed somewhere else since you opened them. Save again to replace them with yours, or discard your changes to see the latest.');
        return;
      }
      const out = await saveRules(number.id, rules);
      queryClient.setQueryData(key, out);
      setDraft(null);
      setEditing(null);
      toast.success('Saved. These rules decide who answers this number.');
    } catch (e) {
      setError(messageText(toUserMessage(e, 'save the rules'))); // the list stays as it was typed
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      title="Who answers this number"
      description={`${number.number}${number.label ? ` · ${number.label}` : ''}. The first rule that fits takes the call.`}
      onSubmit={canEdit ? (e) => void save(e) : undefined}
      footer={
        canEdit ? (
          <>
            <Button type="submit" loading={busy} disabled={draft === null}>
              Save rules
            </Button>
            {draft !== null ? (
              <Button type="button" variant="secondary" disabled={busy} onClick={() => { setDraft(null); setEditing(null); setError(null); }}>
                Discard changes
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      {stored.isError ? (
        <Alert kind="error" title="Couldn’t load the rules" action={<Button variant="secondary" size="sm" loading={stored.isFetching} onClick={() => void stored.refetch()}>Retry</Button>}>
          {toUserMessage(stored.error).detail}
        </Alert>
      ) : !stored.data ? (
        <div aria-busy="true"><Skeleton className="h-16 w-full" /><span className="sr-only">Loading the rules</span></div>
      ) : (
        <>
          {rules.length === 0 ? <p className="m-0 text-text-2">No rules yet. Every call goes to the assistant below.</p> : null}
          <ol role="list" aria-label="Rules, in order" className="m-0 list-none divide-y divide-border rounded-card-sm border border-border p-0">
            {rules.map((r, i) => (
              <li key={i} className="p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="m-0 min-w-0 flex-1">
                    <span className="mr-2 text-meta tabular-nums text-text-3">{i + 1}</span>
                    {ruleSentence(r, names)}
                  </p>
                  {canEdit ? (
                    <span className="flex shrink-0">
                      <IconButton size="sm" variant="quiet" label={`Move rule ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp aria-hidden strokeWidth={1.5} /></IconButton>
                      <IconButton size="sm" variant="quiet" label={`Move rule ${i + 1} down`} disabled={i === rules.length - 1} onClick={() => move(i, 1)}><ArrowDown aria-hidden strokeWidth={1.5} /></IconButton>
                      <IconButton size="sm" variant="quiet" label={`Edit rule ${i + 1}`} aria-expanded={editing === i} onClick={() => setEditing(editing === i ? null : i)}><Pencil aria-hidden strokeWidth={1.5} /></IconButton>
                      <IconButton size="sm" variant="quiet" label={`Delete rule ${i + 1}`} onClick={() => { change(rules.filter((_, k) => k !== i)); setEditing(null); }}><Trash2 aria-hidden strokeWidth={1.5} /></IconButton>
                    </span>
                  ) : null}
                </div>
                {never[i] !== null ? (
                  <p className="m-0 mt-2 flex items-start gap-1.5 text-meta text-status-warning-text">
                    <TriangleAlert aria-hidden strokeWidth={1.75} className="mt-0.5 size-4 shrink-0" />
                    {unreachableWords(never[i]!)}
                  </p>
                ) : null}
                {r.action === 'assistant' && r.agentId && agents.find((a) => a.id === r.agentId)?.published === false ? (
                  <p className="m-0 mt-2 flex items-start gap-1.5 text-meta text-status-warning-text">
                    <TriangleAlert aria-hidden strokeWidth={1.75} className="mt-0.5 size-4 shrink-0" />
                    That assistant is not published, so this rule is skipped until it is.
                  </p>
                ) : null}
                {canEdit && editing === i ? (
                  <RuleFields n={i + 1} rule={r} agents={agents} lists={lists} handover={handover} onChange={(patch) => edit(i, patch)} />
                ) : null}
              </li>
            ))}
          </ol>
          {canEdit && rules.length >= 20 ? <p className="m-0 text-meta text-text-3">A number can have up to 20 rules.</p> : null}
          {canEdit ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={rules.length >= 20}
              onClick={() => {
                change([...rules, { ...NEW_RULE, agentId: agents.find((a) => a.published && a.id !== number.agentId)?.id ?? null }]);
                setEditing(rules.length);
              }}
            >
              <Plus aria-hidden strokeWidth={1.5} />
              Add a rule
            </Button>
          ) : null}
          <div className="rounded-card-sm bg-subtle p-3">
            <p className="m-0 font-medium text-text">At all other times</p>
            <p className="m-0 text-text-2">{otherwise ? `${otherwise} answers.` : number.agentId ? 'The assistant set for this number answers.' : 'No assistant is set for this number yet.'}</p>
          </div>
          {error ? <Alert kind="error">{error}</Alert> : null}
          {draft !== null ? <p role="status" className="m-0 text-meta text-text-3">You have changes that are not saved yet.</p> : null}
        </>
      )}
    </SettingsCard>
  );
}

function RuleFields({
  n,
  rule,
  agents,
  lists,
  handover,
  onChange,
}: {
  n: number;
  rule: Rule;
  agents: (Pick & { published: boolean })[];
  lists: Pick[];
  handover: boolean;
  onChange: (patch: Partial<Rule>) => void;
}) {
  const days = rule.days ?? [0, 1, 2, 3, 4, 5, 6];
  const setDays = (next: number[]) => onChange({ days: next.length === 7 ? null : next });
  const allDay = rule.fromMinute === null;
  return (
    <div className="mt-3 grid gap-4 border-t border-border pt-3">
      <fieldset className="m-0 grid gap-1 border-0 p-0">
        <legend className="mb-1 p-0 text-label font-medium text-text">Days</legend>
        <div className="flex flex-wrap gap-x-4">
          {WEEK_ORDER.map((d) => (
            <Checkbox key={d} label={DAY_NAMES[d]!.slice(0, 3)} aria-label={`${DAY_NAMES[d]} for rule ${n}`} checked={days.includes(d)} onChange={(e) => setDays(e.target.checked ? [...days, d] : days.filter((x) => x !== d))} />
          ))}
        </div>
      </fieldset>
      <Checkbox
        label="All day"
        checked={allDay}
        onChange={(e) => onChange(e.target.checked ? { fromMinute: null, toMinute: null } : { fromMinute: 1200, toMinute: 540 })}
      />
      {!allDay ? (
        <div className="grid grid-cols-2 gap-3">
          <Field label="From">
            <Input type="time" value={timeFromMinute(rule.fromMinute)} onChange={(e) => onChange({ fromMinute: minuteFromTime(e.target.value) })} />
          </Field>
          <Field label="To">
            <Input type="time" value={timeFromMinute(rule.toMinute)} onChange={(e) => onChange({ toMinute: minuteFromTime(e.target.value, true) })} />
          </Field>
        </div>
      ) : null}
      {!allDay ? <p className="m-0 -mt-2 text-meta text-text-3">An end time earlier than the start means overnight, like 8 pm to 9 am.</p> : null}
      {!allDay || rule.days ? (
        <Field label="Time zone">
          <Select value={rule.timeZone ?? ''} onChange={(e) => onChange({ timeZone: e.target.value || null })}>
            {ZONES.map((z) => (
              <option key={z.value ?? ''} value={z.value ?? ''}>{z.label}</option>
            ))}
          </Select>
        </Field>
      ) : null}
      <Field label="Calls from">
        <Select value={rule.listId ?? ''} onChange={(e) => onChange({ listId: e.target.value || null })}>
          <option value="">Everyone</option>
          {lists.map((l) => (
            <option key={l.id} value={l.id}>Only people on {l.name}</option>
          ))}
        </Select>
      </Field>
      <Field label="Who answers">
        <Select
          value={rule.action === 'person' ? 'person' : (rule.agentId ?? '')}
          onChange={(e) => (e.target.value === 'person' ? onChange({ action: 'person', agentId: null }) : onChange({ action: 'assistant', agentId: e.target.value || null }))}
        >
          <option value="">Choose an assistant</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>{a.name}{a.published ? '' : ' (not published)'}</option>
          ))}
          {handover ? <option value="person">Pass to a person</option> : null}
        </Select>
      </Field>
      {rule.action === 'person' ? (
        <Field label="Phone number of the person" hint="Callers are passed to this number.">
          <Input inputMode="tel" value={rule.personNumber ?? ''} onChange={(e) => onChange({ personNumber: e.target.value })} placeholder="+91 98765 43210" />
        </Field>
      ) : null}
    </div>
  );
}
