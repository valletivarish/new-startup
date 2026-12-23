'use client';

/**
 * Calls: every call in the company, in and out, newest first, with the total (K1). It copies People: search-style filters
 * above a list, a sheet over it at /calls/[id]. The filters live in the address (K12), so a reload or a shared link keeps them.
 * Practice calls are hidden until "Include practice calls" is on, except for a company that has only made practice calls.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Lock, PhoneCall, SearchX } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { MoreFilters } from '@/components/shared/more-filters';
import { PrepareDownload } from '@/components/shared/prepare-download';
import { UserInitials } from '@/components/shared/user-initials';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input, SearchInput, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { listCampaigns } from '@/components/campaigns/api';
import { PageHeader, PageMain } from '@/components/ui/page-header';
import { SkeletonRows, useHeldLoading } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { ListCell, ListRow, ListRowPrimary, ListRows } from '@/components/ui/strip';
import { loginPathForReturn } from '@/lib/auth-redirect';
import { ApiClientError, toUserMessage } from '@/lib/errors';
import { formatDuration, formatPhone, formatWhen, INDIA_TIME } from '@/lib/format';
import { useMe } from '@/lib/use-me';
import { useOnline } from '@/lib/use-online';
import { callsKey, callsQuery, filtersFromSearch, getChoices, getUsage, listAssistantNames, listCalls, type CallFilters, type CallLine } from './api';
import { CallSheet } from './call-sheet';
import { useAssignees } from './assignees';
import { currentMonth, GROUP_TONE, minutesText, numberText, flagText, resultText, rupeesText, whoText } from './labels';

export function CallsView() {
  const router = useRouter();
  const routeId = useParams<{ id?: string }>().id ?? null;
  const me = useMe();
  const profile = me.data ?? null;
  const can = (permission: string) => profile?.activeOrganization?.permissions.includes(permission) ?? false;
  const canRead = can('calls.read');

  useEffect(() => {
    if (me.error instanceof ApiClientError && me.error.status === 401) router.push(loginPathForReturn('/calls'));
  }, [me.error, router]);

  // The address is the source on arrival; after that the screen writes to it.
  const [filters, setFilters] = useState<CallFilters>({});
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setFilters(filtersFromSearch(window.location.search));
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    // Open call stays in the path; the filters stay in the query.
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${callsQuery(filters)}`);
  }, [filters, ready]);
  const set = (part: Partial<CallFilters>) => setFilters((f) => ({ ...f, ...part }));
  // Words said: typed freely, asked for once typing stops. A link that brings words fills the box.
  const [draft, setDraft] = useState('');
  useEffect(() => {
    if (ready) setDraft(filters.q ?? '');
    // Only on arrival: after that the box is the source.
  }, [ready]);
  useEffect(() => {
    if (!ready) return;
    const handle = window.setTimeout(() => setFilters((f) => ((f.q ?? '') === draft.trim() ? f : { ...f, q: draft.trim() || undefined })), 280);
    return () => window.clearTimeout(handle);
  }, [draft, ready]);
  const assignees = useAssignees();
  const choices = useQuery({ queryKey: [...callsKey, 'choices'], queryFn: getChoices, enabled: canRead, staleTime: 60_000 });
  const campaigns = useQuery({ queryKey: [...callsKey, 'campaigns'], queryFn: () => listCampaigns({ limit: 100 }), enabled: canRead && can('campaigns.read') });
  const seesCost = can('usage.read') || can('billing.read');

  const rangeProblem = rangeText(filters);
  const calls = useInfiniteQuery({
    queryKey: [...callsKey, 'list', filters],
    queryFn: ({ pageParam }) => listCalls(filters, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: canRead && ready && !rangeProblem,
    staleTime: 15_000,
    // A call on the line changes by itself.
    refetchInterval: (q) => (q.state.data?.pages.some((p) => p.items.some((i) => i.live)) ? 5000 : false),
    placeholderData: keepPreviousData,
  });
  const assistants = useQuery({ queryKey: [...callsKey, 'assistants'], queryFn: listAssistantNames, enabled: canRead });
  const month = currentMonth();
  const usage = useQuery({ queryKey: [...callsKey, 'usage', month], queryFn: () => getUsage(month), enabled: canRead });

  const rows = useMemo(() => calls.data?.pages.flatMap((p) => p.items) ?? [], [calls.data]);
  const total = calls.data?.pages[0]?.total ?? 0;
  const neighbors = useMemo(() => rows.map((r) => r.id), [rows]);
  const inMoreCount = [filters.from, filters.to, filters.campaignId, filters.assigneeId, filters.direction, filters.reason, filters.flagged, filters.minSeconds, filters.maxSeconds, seesCost && filters.minCost, seesCost && filters.maxCost].filter(Boolean).length;
  const narrowed = Object.keys(filters).some((k) => k !== 'practice');
  // Someone whose only calls are practice calls would otherwise see an empty page: show them once, they can untick it.
  const shownPractice = useRef(false);
  const onlyPractice = useQuery({
    queryKey: [...callsKey, 'only-practice'],
    queryFn: () => listCalls({ practice: true }),
    select: (d) => d.total > 0,
    enabled: canRead && ready && calls.isSuccess && total === 0 && !narrowed && !filters.practice && !shownPractice.current,
  });
  useEffect(() => {
    if (!onlyPractice.data || shownPractice.current) return;
    shownPractice.current = true;
    set({ practice: true });
  }, [onlyPractice.data]);
  const clear = () => {
    setDraft('');
    setFilters(filters.practice ? { practice: true } : {});
  };
  const loadingProfile = useHeldLoading(me.isPending);
  const loadingList = useHeldLoading((calls.isPending && calls.fetchStatus !== 'idle') || !ready);

  return (
    <AppShell profile={profile}>
      <PageMain>
        <PageHeader
          title="Calls"
          description="Every call HRVoice made or took. Open one to see what was said."
        />
        {loadingProfile || (!me.data && !me.isError) ? (
          <SkeletonRows rows={6} />
        ) : me.isError ? (
          <LoadError error={me.error} context="load your account" onRetry={() => void me.refetch()} retrying={me.isFetching} />
        ) : !canRead ? (
          <EmptyState icon={<Lock />} title="Calls aren’t shared with you" description="Ask an admin of your company to give you access to calls." />
        ) : (
          <>
            <div className="grid gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <Segmented<'all' | 'needs'>
                  label="Which calls"
                  value={filters.needsPerson ? 'needs' : 'all'}
                  onValueChange={(v) => set({ needsPerson: v === 'needs' || undefined })}
                  options={[
                    { value: 'all', label: 'All calls' },
                    { value: 'needs', label: 'Needs you' },
                  ]}
                />
                {can('calls.read_transcript') ? (
                  <SearchInput
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="Search what people said"
                    aria-label="Search what people said"
                    className="w-full sm:max-w-sm"
                  />
                ) : null}
              </div>
              <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
                <label className="grid gap-1 text-meta text-text-3">
                  Result
                  <Select value={filters.result ?? ''} onChange={(e) => set({ result: e.target.value || undefined })} className="sm:w-60">
                    <option value="">Any result</option>
                    {choices.data?.results.some((r) => r.kind === 'system') ? (
                      <optgroup label="How a call went">
                        {choices.data.results.filter((r, i, all) => r.kind === 'system' && all.findIndex((x) => x.kind === 'system' && x.label === r.label) === i).map((o) => (
                          <option key={o.code} value={o.code}>
                            {o.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {choices.data?.results.some((r) => r.kind === 'assistant') ? (
                      <optgroup label="Your assistants’ results">
                        {choices.data.results.filter((r) => r.kind === 'assistant').map((o) => (
                          <option key={o.code} value={o.code}>
                            {o.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {filters.result && !choices.data?.results.some((r) => r.code === filters.result) ? <option value={filters.result}>{filters.result.replace(/_/g, ' ')}</option> : null}
                  </Select>
                </label>
                <label className="grid gap-1 text-meta text-text-3">
                  Assistant
                  <Select value={filters.assistantId ?? ''} onChange={(e) => set({ assistantId: e.target.value || undefined })} className="sm:w-52">
                    <option value="">Any assistant</option>
                    {(assistants.data?.agents ?? []).map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                </label>
              </div>
              <MoreFilters inUse={inMoreCount}>
                <label className="grid gap-1 text-meta text-text-3">
                  From
                  <Input type="date" value={filters.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} className={`${FILTER_HEIGHT} sm:w-44`} />
                </label>
                <label className="grid gap-1 text-meta text-text-3">
                  To
                  <Input type="date" value={filters.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} className={`${FILTER_HEIGHT} sm:w-44`} />
                </label>
                {can('campaigns.read') ? (
                  <label className="grid gap-1 text-meta text-text-3">
                    Campaign
                    <Select value={filters.campaignId ?? ''} onChange={(e) => set({ campaignId: e.target.value || undefined })} className="sm:w-52">
                      <option value="">Any campaign</option>
                      {(campaigns.data?.items ?? []).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : null}
                {assignees.length > 1 ? (
                <label className="grid gap-1 text-meta text-text-3">
                  Who is following up
                  <Select value={filters.assigneeId ?? ''} onChange={(e) => set({ assigneeId: e.target.value || undefined })} className="sm:w-48">
                    <option value="">Anyone</option>
                    {assignees.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                </label>
                ) : null}
                <label className="grid gap-1 text-meta text-text-3">
                  Direction
                  <Select value={filters.direction ?? ''} onChange={(e) => set({ direction: (e.target.value || undefined) as CallFilters['direction'] })} className="sm:w-40">
                    <option value="">Calls we made and got</option>
                    <option value="out">Outgoing</option>
                    <option value="in">Incoming</option>
                  </Select>
                </label>
                  <label className="grid gap-1 text-meta text-text-3">
                    Why it did not connect
                    <Select value={filters.reason ?? ''} onChange={(e) => set({ reason: e.target.value || undefined })} className="sm:w-52">
                      <option value="">Any reason</option>
                      {(choices.data?.reasons ?? []).map((o) => (
                        <option key={o.code} value={o.code}>
                          {o.label}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label className="grid gap-1 text-meta text-text-3">
                    Shortest (seconds)
                    <Input type="number" min={0} inputMode="numeric" value={filters.minSeconds ?? ''} onChange={(e) => set({ minSeconds: e.target.value || undefined })} className={`${FILTER_HEIGHT} sm:w-36`} />
                  </label>
                  <label className="grid gap-1 text-meta text-text-3">
                    Longest (seconds)
                    <Input type="number" min={0} inputMode="numeric" value={filters.maxSeconds ?? ''} onChange={(e) => set({ maxSeconds: e.target.value || undefined })} className={`${FILTER_HEIGHT} sm:w-36`} />
                  </label>
                  {seesCost ? (
                    <>
                  <label className="grid gap-1 text-meta text-text-3">
                    Costs at least (₹)
                    <Input type="number" min={0} inputMode="decimal" value={filters.minCost ?? ''} onChange={(e) => set({ minCost: e.target.value || undefined })} className={`${FILTER_HEIGHT} sm:w-36`} />
                  </label>
                  <label className="grid gap-1 text-meta text-text-3">
                    Costs at most (₹)
                    <Input type="number" min={0} inputMode="decimal" value={filters.maxCost ?? ''} onChange={(e) => set({ maxCost: e.target.value || undefined })} className={`${FILTER_HEIGHT} sm:w-36`} />
                  </label>
                    </>
                  ) : null}
                <Checkbox label="Only calls marked for follow-up" checked={filters.flagged === true} onChange={(e) => set({ flagged: e.target.checked || undefined })} className="col-span-2 sm:col-span-1" />
              </MoreFilters>
              <div className="flex flex-wrap items-center gap-3">
                <Checkbox label="Include practice calls" checked={filters.practice === true || Boolean(filters.campaignId)} disabled={Boolean(filters.campaignId)} onChange={(e) => set({ practice: e.target.checked || undefined })} />
                {narrowed ? (
                  <Button variant="tertiary" size="sm" onClick={() => clear()}>
                    Clear filters
                  </Button>
                ) : null}
              </div>
            </div>

            <p role="status" className="m-0 text-meta text-text-3">
              {calls.isPlaceholderData ? 'Searching…' : `${total.toLocaleString('en-IN')} ${total === 1 ? 'call' : 'calls'}`}
              {usage.data && usage.data.minutesCharged !== null ? (
                <>
                  {' · '}Paid minutes this month: {minutesText(usage.data.minutesCharged)} (practice calls are free)
                  {usage.data.rupees !== null ? `, ${rupeesText(usage.data.rupees)}` : ''}
                </>
              ) : null}
            </p>

            {rangeProblem ? (
              <Alert kind="warning" title={rangeProblem} />
            ) : loadingList || !calls.data ? (
              calls.isError ? (
                <LoadError error={calls.error} context="load calls" onRetry={() => void calls.refetch()} retrying={calls.isFetching} />
              ) : (
                <SkeletonRows rows={6} />
              )
            ) : (
              <>
                {calls.isError ? <Alert kind="warning" title={toUserMessage(calls.error, 'refresh calls').title} /> : null}
                {rows.length === 0 ? (
                  narrowed ? (
                    <EmptyState
                      icon={<SearchX />}
                      title="No calls match these filters"
                      description="Widen the dates or clear a filter."
                      action={
                        <Button variant="secondary" onClick={() => clear()}>
                          Clear filters
                        </Button>
                      }
                    />
                  ) : (
                    <EmptyState
                      icon={<PhoneCall />}
                      title="No calls yet"
                      description="The calls HRVoice makes or takes will be here, with what was said. A practice call is the quickest way to see one."
                      action={
                        <Button asChild variant="secondary">
                          <Link href="/assistants">Make a practice call</Link>
                        </Button>
                      }
                    />
                  )
                ) : (
                  <ListRows
                    aria-label="Calls"
                    columns="minmax(0,1.3fr) minmax(0,1fr) auto auto"
                    header={
                      <>
                        <span>Person</span>
                        <span>Assistant</span>
                        <span>Length</span>
                        <span>Result</span>
                      </>
                    }
                  >
                    {rows.map((row) => (
                      <CallRow key={row.id} row={row} open={row.id === routeId} seesPeople={can('contacts.read')} />
                    ))}
                  </ListRows>
                )}
                {calls.hasNextPage ? (
                  <div className="flex justify-center">
                    <Button variant="secondary" loading={calls.isFetchingNextPage} onClick={() => void calls.fetchNextPage()}>
                      Show more
                    </Button>
                  </div>
                ) : null}
                {rows.length > 0 ? (
                  <div>
                    <PrepareDownload request={{ kind: 'calls', filter: { ...filters } }} label="Download calls" disabled={Boolean(rangeProblem) || total === 0} />
                  </div>
                ) : null}
              </>
            )}
          </>
        )}
        {routeId && canRead ? (
          <CallSheet
            callId={routeId}
            can={can}
            neighbors={neighbors}
            onOpenCall={(id) => router.replace(`/calls/${id}${callsQuery(filters)}`, { scroll: false })}
            onClose={() => router.replace(`/calls${callsQuery(filters)}`, { scroll: false })}
          />
        ) : null}
      </PageMain>
    </AppShell>
  );
}

/** A range that can't match anything, in words. Empty when fine. */
function rangeText(f: CallFilters): string {
  if (f.from && f.to && f.to < f.from) return 'The “To” date is before the “From” date. Change one of them.';
  if (f.minSeconds && f.maxSeconds && Number(f.minSeconds) > Number(f.maxSeconds)) return '“Shortest” is longer than “Longest”. Change one of them.';
  if (f.minCost && f.maxCost && Number(f.minCost) > Number(f.maxCost)) return '“Costs at least” is more than “Costs at most”. Change one of them.';
  return '';
}

/** As tall as the selects beside them (ui/input.tsx, Select). */
const FILTER_HEIGHT = 'h-10 [@media(pointer:coarse)]:h-11';

function CallRow({ row, open, seesPeople }: { row: CallLine; open: boolean; seesPeople: boolean }) {
  const name = whoText(row, seesPeople);
  const href = `/calls/${row.id}${typeof window === 'undefined' ? '' : window.location.search}`;
  return (
    <ListRow selected={open}>
      <ListRowPrimary
        avatar={<UserInitials name={row.who?.name ?? ''} />}
        title={name}
        meta={[formatWhen(row.startedAt, new Date(), INDIA_TIME), row.direction === 'in' ? 'Incoming' : 'Outgoing', numberText(row.who?.phone ?? null, formatPhone)].filter(Boolean).join(' · ')}
        tag={row.practice ? <span>Practice</span> : undefined}
        href={href}
      />
      <ListCell kind="meta" className="truncate">
        {row.assistant.name}
      </ListCell>
      <ListCell kind="meta">{row.live ? '' : formatDuration(row.connectedSeconds)}</ListCell>
      <ListCell kind="tag" className="flex flex-wrap gap-1">
        <StatusBadge tone={row.live ? 'info' : row.result?.group ? GROUP_TONE[row.result.group] : 'neutral'} icon={row.live ? 'live' : undefined}>
          {resultText(row) || 'No result'}
        </StatusBadge>
        {flagText(row) ? <StatusBadge tone="info">{flagText(row)}</StatusBadge> : null}
      </ListCell>
    </ListRow>
  );
}

function LoadError({ error, context, onRetry, retrying }: { error: unknown; context: string; onRetry: () => void; retrying: boolean }) {
  const online = useOnline();
  if (!online) return <ErrorState variant="offline" onRetry={onRetry} retrying={retrying} />;
  const message = toUserMessage(error, context);
  return <ErrorState title={message.title} cause={message.detail} onRetry={onRetry} retrying={retrying} />;
}
