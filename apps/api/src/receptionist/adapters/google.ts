/**
 * Google adapter for the receptionist's tools: Calendar for appointments, Sheets for the call log,
 * one OAuth sign-in for both. No SDK: JSON over HTTPS with a short-lived access token, refreshed
 * from the stored refresh token and cached in memory until a minute before it expires.
 *
 * Scopes: calendar.events (book, move, cancel), calendar.readonly (free/busy), drive.file (only the
 * sheet HRVoice creates, never the owner's other files), and the account's email.
 */

import type { Appointment, CalendarProvider, CallLog, ToolsAccount, ToolsAccountProvider, TimeRange } from '../ports.js';

const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const USERINFO = 'https://openidconnect.googleapis.com/v1/userinfo';
const CAL = 'https://www.googleapis.com/calendar/v3';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/drive.file',
];
const TZ = 'Asia/Kolkata';
/** The private property that ties an event to the caller who booked it. */
const CALLER = 'hrvoiceCaller';

type Fetch = typeof fetch;

export function createGoogleTools(
  clientId: string,
  clientSecret: string,
  fetchFn: Fetch = fetch,
  timeoutMs = 10_000,
): ToolsAccountProvider {
  const tokens = new Map<string, { access: string; expires: number }>();

  async function json(res: Response, what: string): Promise<Record<string, unknown>> {
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new Error(`${what} failed: HTTP ${res.status}`);
    return body;
  }

  async function token(form: Record<string, string>) {
    const res = await fetchFn(TOKEN, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...form }).toString(),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return json(res, 'Sign-in');
  }

  async function access(refresh: string): Promise<string> {
    const cached = tokens.get(refresh);
    if (cached && cached.expires > Date.now() + 60_000) return cached.access;
    const t = await token({ grant_type: 'refresh_token', refresh_token: refresh });
    const a = String(t['access_token'] ?? '');
    tokens.set(refresh, { access: a, expires: Date.now() + Number(t['expires_in'] ?? 3000) * 1000 });
    return a;
  }

  function api(refresh: string) {
    return async (method: string, url: string, body?: unknown): Promise<Record<string, unknown>> => {
      const res = await fetchFn(url, {
        method,
        headers: { authorization: `Bearer ${await access(refresh)}`, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (method === 'DELETE' && (res.ok || res.status === 410)) return {};
      return json(res, `${method} ${new URL(url).pathname}`);
    };
  }

  const when = (d: Date) => ({ dateTime: d.toISOString(), timeZone: TZ });

  function toAppointment(e: Record<string, unknown>): Appointment {
    const at = (x: unknown) => new Date(String((x as Record<string, unknown> | undefined)?.['dateTime'] ?? ''));
    return {
      id: String(e['id'] ?? ''),
      start: at(e['start']),
      end: at(e['end']),
      title: String(e['summary'] ?? ''),
      notes: String(e['description'] ?? ''),
    };
  }

  function calendar(refresh: string): CalendarProvider {
    const call = api(refresh);
    const events = (id: string) => `${CAL}/calendars/${encodeURIComponent(id)}/events`;
    return {
      async busy(calendarId, from, to) {
        const r = await call('POST', `${CAL}/freeBusy`, {
          timeMin: from.toISOString(),
          timeMax: to.toISOString(),
          timeZone: TZ,
          items: [{ id: calendarId }],
        });
        const cal = (r['calendars'] as Record<string, { busy?: { start: string; end: string }[] }> | undefined)?.[calendarId];
        return (cal?.busy ?? []).map((b): TimeRange => ({ start: new Date(b.start), end: new Date(b.end) }));
      },
      async eventsBetween(calendarId, from, to) {
        const q = new URLSearchParams({
          timeMin: from.toISOString(),
          timeMax: to.toISOString(),
          singleEvents: 'true',
          maxResults: '50',
        });
        const r = await call('GET', `${events(calendarId)}?${q}`);
        return ((r['items'] as Record<string, unknown>[] | undefined) ?? [])
          .filter((e) => e['status'] !== 'cancelled' && e['transparency'] !== 'transparent')
          .map((e) => {
            const a = toAppointment(e);
            const priv = (e['extendedProperties'] as { private?: Record<string, string> } | undefined)?.private;
            return { id: a.id, start: a.start, end: a.end, booked: Boolean(priv?.[CALLER]) };
          });
      },
      async appointmentsFor(calendarId, callerPhone, from) {
        const q = new URLSearchParams({
          privateExtendedProperty: `${CALLER}=${callerPhone}`,
          timeMin: from.toISOString(),
          singleEvents: 'true',
          orderBy: 'startTime',
          maxResults: '5',
        });
        const r = await call('GET', `${events(calendarId)}?${q}`);
        return ((r['items'] as Record<string, unknown>[] | undefined) ?? []).map(toAppointment);
      },
      async book(calendarId, a) {
        const r = await call('POST', events(calendarId), {
          summary: a.title,
          description: a.notes,
          start: when(a.start),
          end: when(a.end),
          extendedProperties: { private: { [CALLER]: a.callerPhone } },
        });
        return toAppointment(r);
      },
      async move(calendarId, id, to) {
        const r = await call('PATCH', `${events(calendarId)}/${encodeURIComponent(id)}`, {
          start: when(to.start),
          end: when(to.end),
        });
        return toAppointment(r);
      },
      async cancel(calendarId, id) {
        await call('DELETE', `${events(calendarId)}/${encodeURIComponent(id)}`);
      },
    };
  }

  function log(refresh: string): CallLog {
    const call = api(refresh);
    return {
      async create(title, header) {
        const r = await call('POST', SHEETS, {
          properties: { title },
          sheets: [{ properties: { title: 'Calls' } }],
        });
        const id = String(r['spreadsheetId'] ?? '');
        await this.append(id, header);
        return id;
      },
      async append(logId, row) {
        await call('POST', `${SHEETS}/${encodeURIComponent(logId)}/values/Calls!A1:append?valueInputOption=RAW`, {
          values: [row],
        });
      },
    };
  }

  return {
    id: 'google',
    label: 'Google Calendar and Google Sheets',
    configured: () => Boolean(clientId && clientSecret),
    authorizeUrl(state, redirectUri) {
      const q = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: SCOPES.join(' '),
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: 'true',
        state,
      });
      return `${AUTH}?${q}`;
    },
    async connect(code, redirectUri) {
      const t = await token({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
      const secret = String(t['refresh_token'] ?? '');
      if (!secret) throw new Error('Sign-in returned no lasting access.');
      tokens.set(secret, { access: String(t['access_token']), expires: Date.now() + Number(t['expires_in'] ?? 3000) * 1000 });
      const me = await fetchFn(USERINFO, {
        headers: { authorization: `Bearer ${String(t['access_token'])}` },
        signal: AbortSignal.timeout(timeoutMs),
      }).then((r) => json(r, 'Account lookup'));
      return { email: String(me['email'] ?? ''), secret };
    },
    open: (secret): ToolsAccount => ({ calendar: calendar(secret), log: log(secret) }),
  };
}
