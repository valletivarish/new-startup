'use client';

/**
 * "What it can do during a call": the actions it may use (up to 10), each with what it does and whether it asks first, and the
 * calendar it books into. Both save with the draft like the other steps. The actions themselves are made on Connections.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { ACTIONS_KEY, listActions, type WebAction } from '@/components/connections/api';
import { KIND_LABEL, plainName } from '@/components/connections/words';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { sayOf } from './assistants-api';
import { useCalendarState } from './calendar-banner';
import { Controls, type StepProps } from './setup-steps';
import { controlId } from './words';

export const MAX_ACTIONS = 10;
const LENGTHS = [15, 20, 30, 45, 60, 90, 120, 180, 240];
export const DEFAULT_CALENDAR = { enabled: true as const, meetingMinutes: 30, noticeHours: 2, title: 'Appointment' };

export function ActionsStep({
  config: c,
  edit,
  canEdit,
  problems,
  can,
  showCalendar,
  needsCalendar,
}: StepProps & { can: (p: string) => boolean; showCalendar: boolean; needsCalendar: boolean }) {
  const query = useQuery({ queryKey: ACTIONS_KEY, queryFn: listActions, enabled: can('integrations.read') });
  const [pick, setPick] = useState('');
  const chosen = c.actions ?? [];
  const saved = query.data?.actions ?? [];
  const byId = new Map(saved.map((a) => [a.id, a]));
  const free = saved.filter((a) => !chosen.includes(a.id));
  const setActions = (actions: string[]) => edit((x) => ({ ...x, actions }));
  const cal = useCalendarState(Boolean(c.calendar) || needsCalendar, can);
  const setCal = (patch: Partial<typeof DEFAULT_CALENDAR>) => edit((x) => ({ ...x, calendar: { ...(x.calendar ?? DEFAULT_CALENDAR), ...patch } }));
  const writes = chosen.some((id) => byId.get(id)?.kind === 'write');

  return (
    <div className="grid gap-6">
      <div className="grid gap-3">
        <h3 className="m-0 text-body font-semibold text-text">Check or change something in your own system</h3>
        <p className="m-0 text-meta text-text-3">For example, look up an order while it talks. Your programmer can set this up.</p>
        {!can('integrations.read') ? (
          <p className="m-0 text-text-2">
            {chosen.length ? `${chosen.length} ${chosen.length === 1 ? 'action is' : 'actions are'} added.` : 'No actions are added.'} You need access to Connections to see or change them.
          </p>
        ) : query.isError ? (
          <Alert kind="error">{sayOf(query.error, 'load your actions')}</Alert>
        ) : !query.data ? (
          <SkeletonRows rows={2} />
        ) : (
          <>
            {chosen.length === 0 ? <p className="m-0 text-text-2">Nothing added. It can still answer and take messages.</p> : null}
            <ul id={controlId('actions')} tabIndex={-1} className="m-0 grid list-none gap-2 p-0 outline-none" aria-label="Actions this assistant may use">
              {chosen.map((id, i) => (
                <ActionRow key={id} id={id} index={i} action={byId.get(id)} canEdit={canEdit} onRemove={() => setActions(chosen.filter((x) => x !== id))} error={problems[`actions.${i}`]} />
              ))}
            </ul>
            {writes ? (
              <Alert kind="info" title="A practice call can change your records">
                A practice call can change things in your own system, like a real call. Use a test order when you practise. It never touches your calendar.
              </Alert>
            ) : null}
            {canEdit ? (
              <div className="flex flex-wrap items-end gap-3">
                {free.length ? (
                  <>
                    <Field label="Add one that is set up" className="min-w-0 flex-1 sm:max-w-xs">
                      <Select value={pick} onChange={(e) => setPick(e.target.value)}>
                        <option value="">Choose one</option>
                        {free.map((a) => (
                          <option key={a.id} value={a.id}>
                            {plainName(a.name)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={!pick || chosen.length >= MAX_ACTIONS}
                      onClick={() => {
                        setActions([...chosen, pick]);
                        setPick('');
                      }}
                    >
                      <Plus aria-hidden strokeWidth={1.5} />
                      Add
                    </Button>
                  </>
                ) : null}
                <Button asChild variant="tertiary">
                  <Link href="/settings/advanced">{saved.length ? 'Ask your programmer for a new one' : 'Ask your programmer to set this up'}</Link>
                </Button>
                {chosen.length >= MAX_ACTIONS ? <span className="text-meta text-text-3">That is the most: {MAX_ACTIONS}.</span> : null}
              </div>
            ) : null}
          </>
        )}
      </div>

      {showCalendar ? (
        <div className="grid gap-4 border-t border-border pt-5">
          <h3 className="m-0 text-body font-semibold text-text">Calendar</h3>
          <div id={controlId('calendar')} tabIndex={-1} className="grid gap-4 outline-none">
            {needsCalendar && !c.calendar ? <Alert kind="warning">This kind of assistant books a time. Turn the calendar on before you make it live.</Alert> : null}
            <Controls canEdit={canEdit}>
              <Checkbox
                label="Let it book, move and cancel times in my calendar"
                checked={Boolean(c.calendar)}
                onChange={(e) => edit((x) => ({ ...x, calendar: e.target.checked ? DEFAULT_CALENDAR : null }))}
              />
              {c.calendar ? (
                <div className="grid items-start gap-4 sm:grid-cols-3">
                  <Field label="Length of a booking" error={problems['calendar.meetingMinutes']}>
                    <Select value={c.calendar.meetingMinutes} onChange={(e) => setCal({ meetingMinutes: Number(e.target.value) })}>
                      {(LENGTHS.includes(c.calendar.meetingMinutes) ? LENGTHS : [...LENGTHS, c.calendar.meetingMinutes].sort((a, b) => a - b)).map((m) => (
                        <option key={m} value={m}>
                          {m} minutes
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Notice needed, in hours" hint="0 to 168." error={problems['calendar.noticeHours']}>
                    <Input type="number" inputMode="numeric" min={0} max={168} value={c.calendar.noticeHours} onChange={(e) => setCal({ noticeHours: Math.max(0, Math.min(168, Math.round(Number(e.target.value) || 0))) })} />
                  </Field>
                  <Field label="Title in the calendar" error={problems['calendar.title']}>
                    <Input maxLength={80} value={c.calendar.title} onChange={(e) => setCal({ title: e.target.value })} />
                  </Field>
                </div>
              ) : null}
            </Controls>
            {c.calendar || needsCalendar ? (
              <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-2 text-text-2">
                {cal ? (
                  <>
                    <StatusBadge tone={cal.status === 'connected' ? 'success' : cal.status === 'needs_attention' ? 'warning' : 'neutral'}>
                      {cal.status === 'connected' ? 'Connected' : cal.status === 'needs_attention' ? 'Needs attention' : 'Not connected yet'}
                    </StatusBadge>
                    <span>{cal.status === 'connected' ? `Bookings go into ${cal.calendar?.account ?? 'your calendar'}.` : (cal.message ?? '')}</span>
                  </>
                ) : (
                  <span>{can('integrations.read') ? 'Checking your calendar.' : 'Its state is on Connections, for people with access to it.'}</span>
                )}
                {can('integrations.read') && cal?.status !== 'connected' ? (
                  <Button asChild variant="secondary" size="sm">
                    <Link href="/settings/connections">{cal?.status === 'needs_attention' ? 'Reconnect it' : 'Connect a calendar'}</Link>
                  </Button>
                ) : null}
              </p>
            ) : null}
            {c.calendar ? <p className="m-0 text-meta text-text-3">A practice call never touches your calendar. It only shows what would have been booked.</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ActionRow({ id, index, action, canEdit, onRemove, error }: { id: string; index: number; action?: WebAction; canEdit: boolean; onRemove: () => void; error?: string }) {
  const name = action ? plainName(action.name) : 'An action that was deleted';
  return (
    <li id={controlId(`actions.${index}`)} tabIndex={-1} className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-input border border-border px-3 py-2.5 outline-none" data-action={id}>
      <div className="min-w-0 flex-1">
        <p className="m-0 flex flex-wrap items-center gap-2 text-body font-medium text-text">
          {name}
          {action ? <StatusBadge tone={action.kind === 'write' ? 'warning' : 'neutral'}>{KIND_LABEL[action.kind]}</StatusBadge> : null}
        </p>
        {action ? (
          <>
            <p className="m-0 text-meta text-text-2">{action.description}</p>
            <p className="m-0 text-meta text-text-3">{action.confirmFirst ? 'Reads the details back and waits for a yes first.' : 'Does it without asking the caller first.'}</p>
          </>
        ) : (
          <p className="m-0 text-meta text-text-2">Remove it from this assistant.</p>
        )}
        {error ? <p role="alert" className="m-0 mt-1 text-meta text-status-danger-text">{error}</p> : null}
      </div>
      {canEdit ? (
        <Button type="button" variant="tertiary" size="sm" onClick={onRemove} aria-label={`Remove ${name}`}>
          <X aria-hidden strokeWidth={1.5} />
          Remove
        </Button>
      ) : null}
    </li>
  );
}
