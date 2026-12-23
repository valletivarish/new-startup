'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Phone, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { SearchInput } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { ListCell, ListRow, ListRowPrimary, ListRows } from '@/components/ui/strip';
import { ApiClientError } from '@/lib/api';
import { toUserMessage } from '@/lib/errors';
import { formatWhen, INDIA_TIME } from '@/lib/format';
import { missingLine, phoneText } from '@/components/contacts/labels';
import { formatPhone } from '@/lib/format';
import { useMe } from '@/lib/use-me';
import { listCalls, recordConsent, requestCall, sayOf, searchPeople, type AssistantDetail, type Person } from './assistants-api';
import { rings } from './assistant-page';
import { consentQuestion, DIRECTION_LABEL, NOT_RINGING, peopleFromCalls } from './words';

/** People: who this assistant has called or taken calls from, a link to Contacts, and Call with the consent question. */
export function PeopleView({ a, can }: { a: AssistantDetail; can: (permission: string) => boolean }) {
  const canReadCalls = can('calls.read');
  const calls = useQuery({ queryKey: ['assistant-calls', a.id, 'people'], queryFn: () => listCalls(a.id, { limit: 100 }), enabled: canReadCalls });
  const people = calls.data ? peopleFromCalls(calls.data.items) : [];
  const canCall = a.direction === 'outgoing' && a.status === 'published' && rings(a) && can('calls.initiate') && can('contacts.read');

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 max-w-[65ch] text-text-2">
          {a.direction === 'incoming'
            ? 'People who rang this assistant. Each person is kept once, with their number, in Contacts.'
            : 'To add people it can call, go to Contacts.'}
        </p>
        {can('contacts.read') ? (
          <Button asChild variant="secondary">
            <Link href="/contacts">
              <Users aria-hidden strokeWidth={1.5} />
              Open Contacts
            </Link>
          </Button>
        ) : null}
      </div>

      {a.direction === 'outgoing' ? <CallSomeone a={a} allowed={canCall} /> : null}

      <section aria-labelledby="who-title" className="grid gap-3">
        <h2 id="who-title" className="m-0 text-title font-semibold text-text">
          {a.direction === 'incoming' ? 'Who rang' : 'Who it has called'}
        </h2>
        {!canReadCalls ? (
          <p className="m-0 text-text-2">You don’t have access to calls.</p>
        ) : calls.isError ? (
          <ErrorState title={toUserMessage(calls.error, 'load the calls').title} cause={toUserMessage(calls.error, 'load the calls').detail} onRetry={() => void calls.refetch()} retrying={calls.isFetching} />
        ) : !calls.data ? (
          <SkeletonRows rows={3} />
        ) : people.length === 0 ? (
          <EmptyState icon={<Users />} title="Nobody yet" description={a.direction === 'incoming' ? 'Callers show here once someone rings its number.' : 'People show here once it has called them.'} className="rounded-card border border-border" />
        ) : (
          <ListRows aria-label="People" columns="minmax(0,2fr) minmax(0,1fr) minmax(0,1.3fr) auto" header={<><span>Person</span><span>Calls</span><span>Last result</span><span>Last call</span></>}>
            {people.map((p) => (
              <ListRow key={p.id}>
                <ListRowPrimary title={p.name} meta={`${DIRECTION_LABEL[a.direction]} · ${p.phone ?? 'No number'}`} href={can('contacts.read') ? `/contacts/${p.id}` : undefined} />
                <ListCell className="max-md:hidden">{p.calls === 1 ? '1 call' : `${p.calls} calls`}</ListCell>
                <ListCell>{p.lastResult ?? 'No result yet'}</ListCell>
                <ListCell>{formatWhen(p.lastAt, new Date(), INDIA_TIME)}</ListCell>
              </ListRow>
            ))}
          </ListRows>
        )}
        {calls.data?.nextCursor ? <p className="m-0 text-meta text-text-3">Showing the most recent calls. The Calls page has all of them.</p> : null}
      </section>
    </div>
  );
}

/** Find a person and press Call. Someone with no usable agreement is asked about once, as the rules say. */
function CallSomeone({ a, allowed }: { a: AssistantDetail; allowed: boolean }) {
  const me = useMe();
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const [target, setTarget] = useState<Person | null>(null);
  const [ask, setAsk] = useState<'no_consent' | 'consent_expired' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const found = useQuery({ queryKey: ['assistant-find', q], queryFn: () => searchPeople(q), enabled: allowed && q.trim().length >= 2 });
  const name = me.data?.user.name ?? 'someone on your team';
  const purpose = a.published?.configuration.callPurpose === 'promotional' ? 'promotional' : 'service';

  function close() {
    setTarget(null);
    setAsk(null);
    setError(null);
  }

  async function place(person: Person, agreed: boolean) {
    setBusy(true);
    setError(null);
    try {
      if (agreed) await recordConsent(person.id, { purpose, granted: true, wording: `Confirmed by ${name} when placing a call` });
      const r = await requestCall(a.id, person.id);
      toast.success(r.status === 'scheduled' ? `The call to ${person.name} is planned for when calling is allowed.` : `Calling ${person.name} now.`);
      void queryClient.invalidateQueries({ queryKey: ['assistant-calls', a.id] });
      close();
    } catch (e) {
      if (e instanceof ApiClientError && e.code === 'consent_required' && !agreed) setAsk(e.reason === 'consent_expired' ? 'consent_expired' : 'no_consent');
      else setError(sayOf(e, 'place the call'));
    } finally {
      setBusy(false);
    }
  }

  if (!allowed) {
    const reason = !rings(a)
      ? NOT_RINGING
      : a.status !== 'published'
        ? 'Make it live first. Then you can phone people with it from here.'
        : null;
    return reason ? <Alert kind="info">{reason}</Alert> : null;
  }

  return (
    <section aria-labelledby="call-title" className="grid gap-3 rounded-card border border-border bg-canvas p-5 sm:p-6">
      <h2 id="call-title" className="m-0 text-title font-semibold text-text">
        Call someone
      </h2>
      <p className="m-0 text-meta text-text-3">Find someone in Contacts. It phones them now, or at the calling hours you set in Settings.</p>
      <SearchInput aria-label="Find a person by name, number or email" placeholder="Name, number or email" value={q} onChange={(e) => setQ(e.target.value)} />
      {found.isError ? <Alert kind="error">{sayOf(found.error, 'search your people')}</Alert> : null}
      {found.data && q.trim().length >= 2 ? (
        found.data.items.length ? (
          <ul role="list" className="m-0 list-none divide-y divide-border rounded-card-sm border border-border p-0">
            {found.data.items.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0">
                  <span className="block truncate text-body font-medium text-text">{p.name}</span>
                  <span className="block text-meta text-text-3">{p.phoneNote ?? (p.blocked ? 'On your do-not-call list' : phoneText(p, formatPhone))}</span>
                </span>
                <Button type="button" size="sm" disabled={!p.callable || p.blocked} onClick={() => setTarget(p)}>
                  <Phone aria-hidden strokeWidth={1.5} />
                  Call
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-meta text-text-3">Nobody matches. Add them in Contacts first.</p>
        )
      ) : null}

      <ConfirmDialog
        open={target !== null && ask === null}
        onOpenChange={(o) => !o && close()}
        tone="real-world"
        title={target ? `Call ${target.name}?` : ''}
        body={['This phones them for real, and uses your minutes. To try it first, use the Practice tab.', target && missingLine(target, a.usesFields)].filter(Boolean).join(' ')}
        confirmLabel="Call"
        busy={busy}
        error={error}
        onConfirm={() => target && void place(target, false)}
      />
      <ConfirmDialog
        open={target !== null && ask !== null}
        onOpenChange={(o) => !o && close()}
        tone="real-world"
        title={ask ? consentQuestion(ask) : ''}
        body={`Say yes only if ${target?.name ?? 'they'} is your customer or applied to you, and expects this call. We save that ${name} said so, and the call goes ahead. If you say no, nothing is saved and no call is made.`}
        confirmLabel="Yes, call them"
        cancelLabel="No"
        busy={busy}
        error={error}
        onConfirm={() => target && void place(target, true)}
      />
    </section>
  );
}
