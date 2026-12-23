'use client';

import Link from 'next/link';
import { useState } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Field, Select } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { SkeletonRows } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { ListCell, ListRow, ListRowPrimary, ListRows } from '@/components/ui/strip';
import { toUserMessage } from '@/lib/errors';
import { campaignKey, listPeople, type Campaign } from './api';
import { POLL_MS } from './campaign-page';
import { PERSON_STATE, phoneText, REASON_CHOICES, REASON_GROUPS, when } from './words';

const LIVE = ['running', 'scheduled'];

/** People: everyone the campaign holds, one row each, with where they are, why, and their last call. Filter by state and reason. */
export function PeopleView({ c, can }: { c: Campaign; can: (permission: string) => boolean }) {
  const [state, setState] = useState('all');
  const [reason, setReason] = useState('');
  const list = useInfiniteQuery({
    queryKey: [...campaignKey(c.id), 'people', state, reason],
    queryFn: ({ pageParam }) => listPeople(c.id, { ...(state === 'all' ? {} : { state }), ...(reason ? { reason } : {}), cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    refetchInterval: LIVE.includes(c.state) ? POLL_MS : false,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total;
  const filtered = state !== 'all' || reason !== '';

  let body;
  if (list.isError && !list.data) {
    const m = toUserMessage(list.error, 'load the people');
    body = <ErrorState title={m.title} cause={m.detail} onRetry={() => void list.refetch()} retrying={list.isFetching} />;
  } else if (!list.data) {
    body = <SkeletonRows rows={4} />;
  } else if (rows.length === 0) {
    body = (
      <EmptyState
        icon={<Users />}
        title={filtered ? 'No one matches' : 'No people yet'}
        description={filtered ? 'Clear the filters to see everyone.' : 'The people are chosen from the lists when you start the campaign.'}
        action={filtered ? <Button variant="secondary" onClick={() => { setState('all'); setReason(''); }}>Clear the filters</Button> : undefined}
        className="rounded-card border border-border"
      />
    );
  } else {
    body = (
      <>
        <ListRows
          aria-label="People in this campaign"
          columns="minmax(0,1.6fr) auto minmax(0,1.4fr) auto minmax(0,1fr) minmax(0,1.2fr)"
          header={
            <>
              <span>Person</span>
              <span>State</span>
              <span>Reason</span>
              <span>Tries</span>
              <span>Next try, India time</span>
              <span>Last result</span>
            </>
          }
        >
          {rows.map((p, i) => (
            <ListRow key={`${p.contactId ?? 'copy'}-${i}`}>
              <ListRowPrimary
                title={p.name ?? (p.contactId ? 'Name hidden' : p.reason === 'in_more_than_one_list' ? 'Another copy of a person' : 'A person who was deleted')}
                meta={phoneText(p.phone) || undefined}
                href={p.contactId && p.name && can('contacts.read') ? `/contacts/${p.contactId}` : undefined}
              />
              <ListCell kind="tag">
                <StatusBadge tone={PERSON_STATE[p.state]?.tone ?? 'neutral'}>{PERSON_STATE[p.state]?.label ?? p.state}</StatusBadge>
              </ListCell>
              <ListCell>{p.reasonLabel}</ListCell>
              <ListCell className="max-md:hidden">{p.tries}</ListCell>
              <ListCell className="max-md:hidden">{p.nextAt ? when(p.nextAt) : ''}</ListCell>
              <ListCell className="text-text">
                {p.lastResult && p.lastCallId ? (
                  <Link href={`/calls/${p.lastCallId}`} className="relative underline decoration-border-input underline-offset-4 hover:decoration-current">
                    {p.lastResult}
                  </Link>
                ) : (
                  (p.lastResult ?? '')
                )}
                {p.lastSummary ? <span className="mt-0.5 block text-meta font-normal text-text-3 [overflow-wrap:anywhere]">{p.lastSummary}</span> : null}
              </ListCell>
            </ListRow>
          ))}
        </ListRows>
        {list.hasNextPage ? (
          <div className="flex justify-center">
            <Button variant="secondary" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
              Show more
            </Button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Segmented
          label="Show people"
          collapseBelow="md"
          options={[{ value: 'all', label: 'Everyone' }, ...Object.entries(PERSON_STATE).map(([value, s]) => ({ value, label: s.label }))]}
          value={state}
          onValueChange={setState}
        />
        <Field label="Reason" className="w-full sm:w-64">
          <Select value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Any reason</option>
            {[...REASON_GROUPS, { label: 'Other', codes: REASON_CHOICES.map((r) => r.code).filter((c) => !REASON_GROUPS.some((g) => g.codes.includes(c))) }].map((g) =>
              g.codes.length ? (
                <optgroup key={g.label} label={g.label}>
                  {g.codes.flatMap((code) => REASON_CHOICES.filter((r) => r.code === code)).map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label}
                    </option>
                  ))}
                </optgroup>
              ) : null,
            )}
          </Select>
        </Field>
      </div>
      {total !== undefined ? <p className="m-0 text-meta text-text-3">{`${total.toLocaleString('en-IN')} ${total === 1 ? 'person' : 'people'}${filtered ? ' match' : ''}`}</p> : null}
      {body}
    </div>
  );
}
