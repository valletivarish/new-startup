'use client';

/**
 * Settings, Connections: one row for each system the company can link (calendar, hiring system),
 * its state, when it was last looked at, and Check now. The calendar also shows whose it is and the days and hours it may book in.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowRight, CircleAlert, RefreshCw } from 'lucide-react';
import { DAYS, capital, useCalendarReturn } from '@/components/settings/receptionist';
import { SectionHead } from '@/components/settings/sections';
import { hourLabel } from '@/components/home/calling-day';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm';
import { ErrorState } from '@/components/ui/error-state';
import { Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { sayOf } from '@/components/assistants/assistants-api';
import { formatWhen } from '@/lib/format';
import { toUserMessage } from '@/lib/errors';
import {
  CONNECTIONS_KEY,
  checkConnection,
  connectCalendar,
  disconnectCalendar,
  getConnections,
  saveCalendarHours,
  type Connection,
  type ConnectionKind,
} from './api';
import { EmailTemplates } from './email-templates';
import { STATE_LABEL, STATE_TONE, checkedText, connectionAdvice, connectionTitle, daysText } from './words';

type Can = (permission: string) => boolean;
const when = (iso: string) => formatWhen(iso);

export function ConnectionsPart({ can }: { can: Can }) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: CONNECTIONS_KEY, queryFn: getConnections, refetchInterval: 60_000 });
  useCalendarReturn(() => void queryClient.invalidateQueries({ queryKey: CONNECTIONS_KEY }));
  // A row with nothing to press (email is not built yet) only says "not connected": left out.
  const items = (query.data?.items ?? []).filter((c) => !(c.kind === 'email' && c.status === 'not_connected'));
  const broken = items.filter((c) => c.status === 'needs_attention');

  return (
    <section aria-labelledby="connections-head" className="space-y-4">
      <SectionHead
        id="connections-head"
        title="Connections"
        description="Link your calendar and other tools here. Each one shows whether it is working."
      />
      {broken.map((c) => (
        <Alert key={c.kind} kind="warning" title={c.message ?? `${connectionTitle(c)} needs attention`}>
          {c.kind === 'calendar'
            ? 'Until it is reconnected, an assistant that books a time skips it and offers to take a message.'
            : 'Check it, or sign in to it again.'}
        </Alert>
      ))}
      {query.isError && !query.data ? (
        <ErrorState
          title={toUserMessage(query.error, 'load your connections').title}
          cause={toUserMessage(query.error, 'load your connections').detail}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : !query.data ? (
        <SkeletonRows rows={3} />
      ) : (
        <ul role="list" className="m-0 list-none divide-y divide-border overflow-hidden rounded-card border border-border bg-canvas p-0">
          {items.map((c) => (
            <li key={c.kind} className="p-4 sm:p-5">
              <Row c={c} can={can} />
            </li>
          ))}
        </ul>
      )}
      {query.data ? <EmailTemplates can={can} /> : null}
    </section>
  );
}

function RowHead({ title, state, detail, checked, actions }: { title: string; state: Connection['status']; detail: string | null; checked?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-x-4">
      <div className="min-w-0 sm:flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="m-0 text-body font-semibold text-text">{title}</h3>
          <StatusBadge tone={STATE_TONE[state]} icon={state === 'needs_attention' ? CircleAlert : undefined}>
            {STATE_LABEL[state]}
          </StatusBadge>
        </div>
        {detail ? <p className="mb-0 mt-1 text-text-2">{detail}</p> : null}
        {checked ? <p className="mb-0 mt-1 text-meta text-text-3">{checked}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

function Row({ c, can }: { c: Connection; can: Can }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const check = useMutation({
    mutationFn: () => checkConnection(c.kind as ConnectionKind),
    onSuccess: (r) => {
      setError(null);
      queryClient.setQueryData(CONNECTIONS_KEY, r);
    },
    onError: (e) => setError(sayOf(e, `check ${connectionTitle(c).toLowerCase()}`)),
  });
  const cal = c.calendar;
  const detail =
    c.kind === 'calendar' && c.status === 'connected' && cal?.account
      ? `Connected as ${cal.account}${cal.calendarName ? `, ${cal.calendarName}` : ''}.`
      : c.kind === 'records' && c.status === 'not_connected'
        ? `${connectionAdvice(c) ?? ''} Only if you use one.`.trim()
        : connectionAdvice(c);
  const actions = (
    <>
      {can('integrations.update') && c.status !== 'not_connected' ? (
        <Button variant="secondary" size="sm" loading={check.isPending} onClick={() => check.mutate()} aria-label={`Check now, ${connectionTitle(c).toLowerCase()}`}>
          <RefreshCw aria-hidden strokeWidth={1.5} />
          Check now
        </Button>
      ) : null}
      {c.kind === 'records' ? (
        <Button asChild variant="secondary" size="sm">
          <Link href="/settings/sources">
            {c.status === 'connected' ? 'Open' : 'Set up'}
            <ArrowRight aria-hidden strokeWidth={1.5} />
          </Link>
        </Button>
      ) : null}
      {c.kind === 'calendar' ? <CalendarButtons c={c} can={can} /> : null}
    </>
  );
  return (
    <div className="grid gap-4">
      <RowHead title={connectionTitle(c)} state={c.status} detail={detail} checked={c.status === 'not_connected' ? undefined : checkedText(c.checkedAt, when)} actions={actions} />
      {error ? <Alert kind="error">{error}</Alert> : null}
      {c.kind === 'calendar' && cal && c.status !== 'not_connected' ? <BookingHoursForm c={c} can={can} /> : null}
      {c.kind === 'calendar' && !cal?.connectAvailable && c.status === 'not_connected' ? (
        <p className="m-0 text-meta text-text-3">Connecting a calendar isn’t available yet. Until it is, assistants take messages instead of booking.</p>
      ) : null}
    </div>
  );
}

function CalendarButtons({ c, can }: { c: Connection; can: Can }) {
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const connect = useMutation({
    mutationFn: connectCalendar,
    onSuccess: (r) => window.location.assign(r.url),
    onError: (e) => toast.error(sayOf(e, 'connect your calendar')),
  });
  const disconnect = useMutation({
    mutationFn: disconnectCalendar,
    onSuccess: () => {
      setAsking(false);
      toast.success('Calendar disconnected. Assistants take messages until you connect one again.');
      void queryClient.invalidateQueries({ queryKey: CONNECTIONS_KEY });
    },
  });
  const account = c.calendar?.account;
  const mayConnect = can('integrations.create') || can('organization.update');
  return (
    <>
      {account && can('organization.update') ? (
        <Button variant="secondary" size="sm" onClick={() => setAsking(true)}>
          Disconnect
        </Button>
      ) : null}
      {(!account || c.status === 'needs_attention') && c.calendar?.connectAvailable && mayConnect ? (
        <Button size="sm" loading={connect.isPending} onClick={() => connect.mutate()}>
          {account ? 'Reconnect' : `Connect ${c.label.toLowerCase()}`}
        </Button>
      ) : null}
      <ConfirmDialog
        open={asking}
        onOpenChange={(o) => !o && !disconnect.isPending && setAsking(false)}
        tone="danger"
        title="Disconnect your calendar?"
        body="Assistants that book a time can no longer book. They offer to take a message instead. Bookings already in your calendar stay there. You can connect it again at any time."
        confirmLabel="Disconnect"
        busy={disconnect.isPending}
        error={disconnect.isError ? sayOf(disconnect.error, 'disconnect your calendar') : null}
        onConfirm={() => disconnect.mutate()}
      />
    </>
  );
}

/** The days and hours an assistant may book in. The same days and hours as Settings, Incoming calls. */
function BookingHoursForm({ c, can }: { c: Connection; can: Can }) {
  const queryClient = useQueryClient();
  const saved = c.calendar!.bookingHours;
  const [days, setDays] = useState<number[]>(saved.workDays);
  const [open, setOpen] = useState(saved.openHour);
  const [close, setClose] = useState(saved.closeHour);
  const [error, setError] = useState<string | null>(null);
  const canEdit = can('integrations.update') && c.status !== 'not_connected';
  const changed = open !== saved.openHour || close !== saved.closeHour || days.join() !== saved.workDays.join();
  const save = useMutation({
    mutationFn: () => saveCalendarHours({ openHour: open, closeHour: close, workDays: days }),
    onSuccess: (r) => {
      setError(null);
      queryClient.setQueryData(CONNECTIONS_KEY, r);
      toast.success('Saved. Assistants book only in these days and hours.');
    },
    onError: (e) => setError(sayOf(e, 'save the booking hours')),
  });
  const problem = close <= open ? 'Choose a closing hour that is after the opening hour.' : days.length === 0 ? 'Pick at least one day.' : null;
  return (
    <form
      noValidate
      aria-label="Days and hours it books"
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem && changed) save.mutate();
      }}
      className="grid gap-3 rounded-input bg-subtle p-4"
    >
      <fieldset className="m-0 grid gap-1.5 border-0 p-0" disabled={!canEdit}>
        <legend className="mb-1.5 text-label font-medium text-text">Days it books on</legend>
        <div className="flex flex-wrap gap-x-3">
          {DAYS.map((d, i) => (
            <Checkbox
              key={d}
              label={d}
              checked={days.includes(i + 1)}
              onChange={(e) => setDays((cur) => (e.target.checked ? [...cur, i + 1].sort() : cur.filter((x) => x !== i + 1)))}
            />
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-end gap-4">
        <label className="grid gap-1.5 text-label text-text-2">
          Book from
          <Select value={open} disabled={!canEdit} onChange={(e) => setOpen(Number(e.target.value))}>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {capital(hourLabel(h))}
              </option>
            ))}
          </Select>
        </label>
        <label className="grid gap-1.5 text-label text-text-2">
          Book until
          <Select value={close} disabled={!canEdit} onChange={(e) => setClose(Number(e.target.value))}>
            {Array.from({ length: 24 }, (_, i) => i + 1).map((h) => (
              <option key={h} value={h}>
                {capital(hourLabel(h))}
              </option>
            ))}
          </Select>
        </label>
        {canEdit ? (
          <Button type="submit" variant="secondary" loading={save.isPending} disabled={!changed || Boolean(problem)}>
            Save hours
          </Button>
        ) : null}
      </div>
      <p className="m-0 text-meta text-text-3">
        Now: {daysText(saved.workDays)}, {hourLabel(saved.openHour)} to {hourLabel(saved.closeHour)}.
      </p>
      {problem && changed ? <p className="m-0 text-meta text-status-danger-text">{problem}</p> : null}
      {error ? <Alert kind="error">{error}</Alert> : null}
    </form>
  );
}
