'use client';

/**
 * Settings → Incoming calls. HRVoice answers calls to the company's number: tells callers what
 * the owner wrote, takes a message, and books, moves and cancels appointments in the connected
 * calendar when that is set up. The calendar's name
 * comes from the API (connectLabel), so this file names no vendor.
 */

import { useEffect, useId, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { hourLabel } from '@/components/home/calling-day';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import {
  disconnectReceptionistAccount,
  getReceptionist,
  startReceptionistConnect,
  updateReceptionist,
  type Receptionist as Settings,
  type ReceptionistUpdate,
} from '@/lib/api';
import { messageText, toUserMessage } from '@/lib/errors';
import { usePermissions } from '@/lib/use-me';
import { useTelephony } from '@/features/telephony/use-telephony';
import { useCalendarState } from '@/components/assistants/calendar-banner';
import { SettingsCard } from './sections';

const KEY = ['receptionist'];
export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const SLOTS = [10, 15, 20, 30, 45, 60];
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What the calendar sign-in came back with (?calendar=<code>), as one sentence. */
export function connectMessage(code: string): { ok: boolean; text: string } | null {
  switch (code) {
    case 'connected':
      return { ok: true, text: 'Calendar connected. HRVoice now books callers into it.' };
    case 'denied':
      return { ok: false, text: 'The calendar wasn’t connected because access was declined. Connect again and allow access.' };
    case 'expired':
      return { ok: false, text: 'The sign-in took too long. Connect again.' };
    case 'failed':
      return { ok: false, text: 'The calendar couldn’t be connected. Try again in a minute.' };
    default:
      return null;
  }
}

/** The calendar sign-in comes back to this page with ?calendar=<code>: say how it went, once, and clean the address. */
export function useCalendarReturn(onResult?: (ok: boolean) => void) {
  useEffect(() => {
    const url = new URL(window.location.href);
    const code = url.searchParams.get('calendar');
    if (code === null) return;
    const m = connectMessage(code);
    if (m) (m.ok ? toast.success : toast.error)(m.text);
    if (m) onResult?.(m.ok);
    url.searchParams.delete('calendar');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);
}

/** Settings → Incoming calls and the phone assistant's Set up page show these same settings. */
export function ReceptionistSection({ canEdit, linkToAssistant = true }: { canEdit: boolean; linkToAssistant?: boolean }) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: KEY, queryFn: getReceptionist });

  useCalendarReturn();

  if (query.isError) return <p className="m-0 text-text-2">Couldn’t load the incoming call settings. Reload the page to try again.</p>;
  if (!query.data) return <p className="m-0 text-text-2">Loading…</p>;
  const set = (next: Settings) => queryClient.setQueryData(KEY, next);
  return (
    <div className="space-y-4">
      <CallsCard data={query.data} canEdit={canEdit} onSaved={set} assistantId={linkToAssistant ? (query.data.assistantId ?? null) : undefined} />
      <CalendarCard data={query.data} canEdit={canEdit} onChanged={() => void query.refetch()} />
    </div>
  );
}

/** Its greeting, voice and wording are set on the assistant's own page. */
function AssistantLink({ assistantId }: { assistantId: string | null }) {
  const { can } = usePermissions();
  if (!can('agents.read')) return null;
  return (
    <Link href={assistantId ? `/assistants/${assistantId}/setup` : '/assistants'}>
      {assistantId ? 'Change its greeting, voice and wording' : 'Choose its greeting, voice and wording'}
    </Link>
  );
}

function CallsCard({ data, canEdit, onSaved, assistantId }: { data: Settings; canEdit: boolean; onSaved: (s: Settings) => void; assistantId?: string | null }) {
  const telephony = useTelephony();
  const realCallsOff = Boolean(telephony.data && !telephony.data.openOutbound);
  const [draft, setDraft] = useState<ReceptionistUpdate>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const v = { ...data, ...draft };
  const changed = Object.keys(draft).length > 0;
  const openId = useId();
  const closeId = useId();
  const edit = (patch: ReceptionistUpdate) => {
    setDraft((d) => ({ ...d, ...patch }));
    setError(null);
  };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!canEdit || busy || !changed) return;
    setBusy(true);
    try {
      const body = { ...draft };
      if (body.notifyEmail !== undefined) body.notifyEmail = body.notifyEmail?.trim() || null;
      onSaved(await updateReceptionist(body));
      setDraft({});
      toast.success(v.enabled ? (realCallsOff ? 'Saved. HRVoice will answer once real calls are switched on for you.' : 'Saved. HRVoice answers your calls.') : 'Saved.');
    } catch (e) {
      setError(messageText(toUserMessage(e, 'save your incoming call settings')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      title="Incoming calls"
      description={
        <>
          When someone phones your number, HRVoice answers, tells them what you want them to know and takes a message.{' '}
          {assistantId !== undefined ? <AssistantLink assistantId={assistantId} /> : null}
        </>
      }
      onSubmit={canEdit ? (event) => void save(event) : undefined}
      footer={
        canEdit ? (
          <Button type="submit" loading={busy} disabled={!changed}>
            Save
          </Button>
        ) : null
      }
    >
      <Checkbox
        label="Let HRVoice answer my phone"
        checked={v.enabled}
        disabled={!canEdit}
        onChange={(e) => edit({ enabled: e.target.checked })}
      />
      <Field
        label="Opening hours, prices and other things callers ask"
        hint="HRVoice tells callers this when it matters. For example: Open 10 am to 9 pm, closed on Diwali. Orders for 50 boxes need 2 days."
      >
        <Textarea
          rows={5}
          maxLength={4000}
          value={v.notes}
          disabled={!canEdit}
          onChange={(e) => edit({ notes: e.target.value })}
        />
      </Field>
      <details>
        <summary className="cursor-pointer text-label font-medium text-text">Appointments (optional)</summary>
        <div className="mt-3 space-y-4">
      <fieldset className="m-0 grid gap-1.5 border-0 p-0">
        <legend className="mb-1.5 text-label font-medium text-text">Days you take appointments</legend>
        <div className="flex flex-wrap gap-x-3">
          {DAYS.map((d, i) => (
            <Checkbox
              key={d}
              label={d}
              checked={v.workDays.includes(i + 1)}
              disabled={!canEdit}
              onChange={(e) =>
                edit({
                  workDays: e.target.checked
                    ? [...v.workDays, i + 1].sort()
                    : v.workDays.filter((x) => x !== i + 1),
                })
              }
            />
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-end gap-4">
        <label htmlFor={openId} className="grid gap-1.5 text-label text-text-2">
          Open from
          <Select id={openId} value={v.openHour} disabled={!canEdit} onChange={(e) => edit({ openHour: Number(e.target.value) })}>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {capital(hourLabel(h))}
              </option>
            ))}
          </Select>
        </label>
        <label htmlFor={closeId} className="grid gap-1.5 text-label text-text-2">
          Until
          <Select id={closeId} value={v.closeHour} disabled={!canEdit} onChange={(e) => edit({ closeHour: Number(e.target.value) })}>
            {Array.from({ length: 24 }, (_, i) => i + 1).map((h) => (
              <option key={h} value={h}>
                {capital(hourLabel(h))}
              </option>
            ))}
          </Select>
        </label>
        <Field label="Each appointment">
          <Select value={v.slotMinutes} disabled={!canEdit} onChange={(e) => edit({ slotMinutes: Number(e.target.value) })}>
            {SLOTS.map((m) => (
              <option key={m} value={m}>
                {m} minutes
              </option>
            ))}
          </Select>
        </Field>
      </div>
        </div>
      </details>
      <Field
        label="Email each call to"
        hint="After every call you get who called, what HRVoice booked or changed, and any message they left."
        error={error}
      >
        <Input
          type="email"
          inputMode="email"
          placeholder="you@yourcompany.in"
          value={v.notifyEmail ?? ''}
          disabled={!canEdit}
          onChange={(e) => edit({ notifyEmail: e.target.value })}
        />
      </Field>
    </SettingsCard>
  );
}

function CalendarCard({ data, canEdit, onChanged }: { data: Settings; canEdit: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const { can } = usePermissions();
  const broken = useCalendarState(Boolean(data.account), can)?.status === 'needs_attention';

  async function connect() {
    setBusy(true);
    try {
      window.location.assign((await startReceptionistConnect()).url);
    } catch (e) {
      toast.error(messageText(toUserMessage(e, 'connect your calendar')));
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await disconnectReceptionistAccount();
      toast.success('Calendar disconnected. HRVoice takes messages until you connect one again.');
      onChanged();
    } catch (e) {
      toast.error(messageText(toUserMessage(e, 'disconnect your calendar')));
    } finally {
      setBusy(false);
    }
  }

  const account = data.account;
  return (
    <SettingsCard
      title="Your calendar (optional)"
      description="Only needed if HRVoice books appointments. It offers times your calendar shows as free, and every booking appears in it straight away."
      footer={
        !canEdit ? null : account ? (
          <>
            {broken && data.connectLabel ? (
              <Button loading={busy} onClick={() => void connect()}>
                Reconnect
              </Button>
            ) : null}
            <Button variant="secondary" loading={busy} onClick={() => void disconnect()}>
              Disconnect
            </Button>
          </>
        ) : data.connectLabel ? (
          <Button loading={busy} onClick={() => void connect()}>
            Connect {data.connectLabel}
          </Button>
        ) : null
      }
    >
      {account && broken ? (
        <p className="m-0 text-status-danger-text">
          Needs attention. Reconnect it. The sign-in to <strong>{account.email}</strong> stopped working, so until it is
          reconnected HRVoice skips booking and takes a message.
        </p>
      ) : account ? (
        <p className="m-0 text-text">
          Connected as <strong>{account.email}</strong>
          {account.label ? ` (${account.label})` : ''}. After every call HRVoice also adds a row to a call log sheet in
          this account.
        </p>
      ) : data.connectLabel ? (
        <p className="m-0 text-text-2">
          Not connected. Until you connect one, HRVoice answers questions and takes messages but can’t book appointments.
        </p>
      ) : (
        <p className="m-0 text-text-2">
          Connecting a calendar isn’t available yet. Until it is, HRVoice answers questions and takes messages.
        </p>
      )}
    </SettingsCard>
  );
}
