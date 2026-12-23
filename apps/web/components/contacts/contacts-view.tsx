'use client';

/**
 * Contacts: everyone in the company, whichever job or assistant they came through, in one list. It copies People:
 * search, filters that combine, tags, lists, a person's sheet over the list at /contacts/[id] (the route layout keeps
 * this page mounted, so the filters are still there when the sheet closes). Many people at once through the boxes.
 */

import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ListPlus, Lock, Phone, SearchX, Settings2, Upload, UserPlus, UsersRound } from 'lucide-react';
import { toast } from 'sonner';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { PrepareDownload } from '@/components/shared/prepare-download';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Alert } from '@/components/ui/notice';
import { PageHeader, PageMain } from '@/components/ui/page-header';
import { SkeletonRows, useHeldLoading } from '@/components/ui/skeleton';
import { ListRows } from '@/components/ui/strip';
import { loginPathForReturn } from '@/lib/auth-redirect';
import { ApiClientError, toUserMessage } from '@/lib/errors';
import { useMe } from '@/lib/use-me';
import { useOnline } from '@/lib/use-online';
import {
  addList,
  bulkContacts,
  contactsKey,
  isPickedList,
  PICKED_LIST,
  listContacts,
  listFields,
  listLists,
  listChoices,
  listViews,
  type BulkAction,
  type ContactFilter,
} from './api';
import { ImportDialog } from './import-dialog';
import { ContactFilters } from './contact-filters';
import { ContactRow } from './contact-row';
import { BulkValueDialog, SaveFilterDialog } from './filter-dialogs';
import { isUnfiltered } from './labels';
import { PersonForm } from './person-form';
import { PersonSheet } from './person-sheet';
import { SetupDialog } from './setup-dialog';

const BULK_DELETE_MAX = 200;

export function ContactsView() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const routeId = useParams<{ id?: string }>().id ?? null;
  const me = useMe();
  const profile = me.data ?? null;
  const can = (permission: string) => profile?.activeOrganization?.permissions.includes(permission) ?? false;
  const canRead = can('contacts.read');
  const canSeeNumbers = can('candidates.read_pii');

  useEffect(() => {
    if (me.error instanceof ApiClientError && me.error.status === 401) router.push(loginPathForReturn('/contacts'));
  }, [me.error, router]);

  const [draft, setDraft] = useState('');
  const [filter, setFilter] = useState<ContactFilter>({});
  useEffect(() => {
    const handle = window.setTimeout(() => setFilter((f) => ({ ...f, q: draft.trim() || undefined })), 280);
    return () => window.clearTimeout(handle);
  }, [draft]);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [adding, setAdding] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [managing, setManaging] = useState(false);
  const [bulk, setBulk] = useState<BulkAction | null>(null);
  const [saving, setSaving] = useState(false);
  const [naming, setNaming] = useState(false);

  const people = useInfiniteQuery({
    queryKey: [...contactsKey, 'list', filter],
    queryFn: ({ pageParam }) => listContacts(filter, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: canRead,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
  const lists = useQuery({ queryKey: [...contactsKey, 'lists'], queryFn: listLists, enabled: canRead });
  const fields = useQuery({ queryKey: [...contactsKey, 'fields'], queryFn: listFields, enabled: canRead });
  const views = useQuery({ queryKey: [...contactsKey, 'views'], queryFn: listViews, enabled: canRead });
  const choices = useQuery({ queryKey: [...contactsKey, 'choices'], queryFn: listChoices, enabled: canRead });

  const rows = useMemo(() => people.data?.pages.flatMap((p) => p.items) ?? [], [people.data]);
  const total = people.data?.pages[0]?.total ?? 0;
  const neighbors = useMemo(() => rows.map((r) => r.id), [rows]);

  // A new search or filter starts a new selection.
  useEffect(() => {
    setSelected(new Set());
    setAllMatching(false);
  }, [filter]);

  const ownLists = (lists.data?.items ?? []).filter((l) => !isPickedList(l));
  const loadingProfile = useHeldLoading(me.isPending);
  const loadingList = useHeldLoading(people.isPending && people.fetchStatus !== 'idle');
  const unfiltered = isUnfiltered(filter);

  async function runBulk(action: BulkAction, value?: string) {
    setSaving(true);
    try {
      const select = allMatching ? { filter } : { ids: [...selected] };
      const result = await bulkContacts(select, action, value);
      toast.success(
        action === 'delete'
          ? `Deleted ${result.changed} ${result.changed === 1 ? 'person' : 'people'}${result.failed ? `. ${result.failed} could not be deleted yet.` : ''}`
          : `Changed ${result.changed} ${result.changed === 1 ? 'person' : 'people'}`,
      );
      setSelected(new Set());
      setAllMatching(false);
      setBulk(null);
      void queryClient.invalidateQueries({ queryKey: contactsKey });
    } catch (e) {
      const m = toUserMessage(e, 'change these people');
      toast.error(`${m.title} ${m.detail}`.trim());
    } finally {
      setSaving(false);
    }
  }

  /** The chosen people go into a new list, and "Create a campaign" opens with that list ticked. */
  async function callThese() {
    setSaving(true);
    try {
      const made = await addList(`${PICKED_LIST} ${new Date().toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Kolkata' })}`);
      await bulkContacts(allMatching ? { filter } : { ids: [...selected] }, 'add_to_list', made.id);
      void queryClient.invalidateQueries({ queryKey: contactsKey });
      router.push(`/campaigns?new=${made.id}&picked=${count}`);
    } catch (e) {
      const m = toUserMessage(e, 'start the campaign');
      toast.error(`${m.title} ${m.detail}`.trim());
      setSaving(false);
    }
  }

  const picked = selected.size;
  const pageAllChecked = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const count = allMatching ? total : picked;

  return (
    <AppShell profile={profile}>
      <PageMain>
        <PageHeader
          title="Contacts"
          description="Everyone your assistants can call."
          actions={
            canRead ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => setManaging(true)}>
                  <Settings2 aria-hidden strokeWidth={1.5} />
                  Lists and fields
                </Button>
                {can('contacts.create') ? (
                  <>
                    <Button variant="secondary" onClick={() => setUploading(true)}>
                      <Upload aria-hidden strokeWidth={1.5} />
                      Upload a spreadsheet
                    </Button>
                    <Button onClick={() => setAdding(true)}>
                      <UserPlus aria-hidden strokeWidth={1.5} />
                      Add a person
                    </Button>
                  </>
                ) : null}
              </div>
            ) : undefined
          }
        />
        {loadingProfile || (!me.data && !me.isError) ? (
          <SkeletonRows rows={6} />
        ) : me.isError ? (
          <LoadError error={me.error} context="load your account" onRetry={() => void me.refetch()} retrying={me.isFetching} />
        ) : !canRead ? (
          <EmptyState icon={<Lock />} title="Contacts aren’t shared with you" description="Ask an admin of your company to give you access to contacts." />
        ) : loadingList || !people.data ? (
          people.isError ? (
            <LoadError error={people.error} context="load contacts" onRetry={() => void people.refetch()} retrying={people.isFetching} />
          ) : (
            <SkeletonRows rows={6} />
          )
        ) : total === 0 && unfiltered && !draft ? (
          <EmptyState
            icon={<UsersRound />}
            title="No one in Contacts yet"
            description="Add the people your assistants can call, one at a time or from a spreadsheet."
            action={
              can('contacts.create') ? (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button onClick={() => setAdding(true)}>
                    <UserPlus aria-hidden strokeWidth={1.5} />
                    Add a person
                  </Button>
                  <Button variant="secondary" onClick={() => setUploading(true)}>
                    <Upload aria-hidden strokeWidth={1.5} />
                    Upload a spreadsheet
                  </Button>
                </div>
              ) : undefined
            }
          />
        ) : (
          <>
            {people.isError ? (
              <Alert
                kind="warning"
                title={toUserMessage(people.error, 'refresh contacts').title}
                action={
                  <Button variant="secondary" size="sm" loading={people.isFetching} onClick={() => void people.refetch()}>
                    Retry
                  </Button>
                }
              />
            ) : null}
            <ContactFilters
              draft={draft}
              setDraft={setDraft}
              filter={filter}
              setFilter={setFilter}
              tags={choices.data?.tags ?? []}
              results={choices.data?.results ?? []}
              lists={ownLists}
              fields={fields.data?.items ?? []}
              views={views.data?.items ?? []}
              canSeeNumbers={canSeeNumbers}
              canCreate={can('contacts.create')}
              canUpdate={can('contacts.update')}
              onSave={() => setNaming(true)}
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p role="status" className="m-0 text-meta text-text-3">
                {total} {total === 1 ? 'person' : 'people'}
                {people.isPlaceholderData ? ' · Searching…' : ''}
              </p>
              <div className="flex flex-wrap items-start gap-2">
                {filter.listId && can('campaigns.create') ? (
                  <Button asChild variant="secondary">
                    <Link href={`/campaigns?new=${filter.listId}`}>
                      <Phone aria-hidden strokeWidth={1.5} />
                      Call this list
                    </Link>
                  </Button>
                ) : null}
                <PrepareDownload request={{ kind: 'contacts', filter: { ...filter } }} label="Download" disabled={total === 0} />
              </div>
            </div>

            {picked > 0 && can('contacts.update') ? (
              <div className="flex flex-wrap items-center gap-2 rounded-card border border-border bg-subtle px-4 py-3">
                <span className="text-label font-medium text-text">{count} selected</span>
                {pageAllChecked && !allMatching && total > rows.length ? (
                  <Button variant="tertiary" size="sm" onClick={() => setAllMatching(true)}>
                    Select all {total} that match
                  </Button>
                ) : null}
                {can('campaigns.create') ? (
                  <Button size="sm" loading={saving} onClick={() => void callThese()}>
                    <Phone aria-hidden strokeWidth={1.5} />
                    Call these people
                  </Button>
                ) : null}
                <Button variant="secondary" size="sm" onClick={() => setBulk('add_tag')}>
                  Add a tag
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setBulk('remove_tag')}>
                  Remove a tag
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setBulk('add_to_list')}>
                  <ListPlus aria-hidden strokeWidth={1.5} />
                  Add to a list
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setBulk('remove_from_list')}>
                  Remove from a list
                </Button>
                {can('contacts.delete') ? (
                  <Button variant="destructive" size="sm" onClick={() => setBulk('delete')}>
                    Delete
                  </Button>
                ) : null}
              </div>
            ) : null}

            {rows.length === 0 ? (
              <EmptyState
                icon={<SearchX />}
                title="No one matches these filters"
                description="Search by name, email or mobile number, or clear a filter."
                action={
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setDraft('');
                      setFilter({});
                    }}
                  >
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <>
                {can('contacts.update') ? (
                  <Checkbox
                    label="Select everyone shown"
                    checked={pageAllChecked}
                    indeterminate={picked > 0 && !pageAllChecked}
                    onChange={(e) => {
                      setAllMatching(false);
                      setSelected(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set());
                    }}
                  />
                ) : null}
                <ListRows
                  aria-label="Contacts"
                  columns={can('contacts.update') ? 'auto minmax(0,1.3fr) minmax(0,1fr) auto' : 'minmax(0,1.3fr) minmax(0,1fr) auto'}
                  header={
                    <>
                      {can('contacts.update') ? <span /> : null}
                      <span>Person</span>
                      <span>Last call</span>
                      <span>OK to call</span>
                    </>
                  }
                >
                  {rows.map((row) => (
                    <ContactRow
                      key={row.id}
                      row={row}
                      open={row.id === routeId}
                      checked={allMatching || selected.has(row.id)}
                      onCheck={
                        can('contacts.update')
                          ? (on) => {
                              setAllMatching(false);
                              setSelected((s) => {
                                const next = new Set(s);
                                if (on) next.add(row.id);
                                else next.delete(row.id);
                                return next;
                              });
                            }
                          : undefined
                      }
                    />
                  ))}
                </ListRows>
                {people.hasNextPage ? (
                  <div className="flex justify-center">
                    <Button variant="secondary" loading={people.isFetchingNextPage} onClick={() => void people.fetchNextPage()}>
                      Show more
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </>
        )}

        {routeId && canRead ? (
          <PersonSheet
            contactId={routeId}
            can={can}
            neighbors={neighbors}
            onOpenPerson={(id) => router.replace(`/contacts/${id}`, { scroll: false })}
            onClose={() => router.replace('/contacts', { scroll: false })}
          />
        ) : null}
        {naming ? <SaveFilterDialog filter={filter} onClose={() => setNaming(false)} /> : null}
        {adding ? <PersonForm open onOpenChange={setAdding} /> : null}
        {uploading ? <ImportDialog open onOpenChange={setUploading} lists={ownLists} /> : null}
        {managing ? <SetupDialog open onOpenChange={setManaging} can={can} /> : null}
        {bulk && bulk !== 'delete' ? (
          <BulkValueDialog
            action={bulk}
            count={count}
            lists={ownLists}
            busy={saving}
            onClose={() => setBulk(null)}
            onRun={(value) => void runBulk(bulk, value)}
          />
        ) : null}
        <ConfirmDialog
          open={bulk === 'delete'}
          onOpenChange={(open) => !open && !saving && setBulk(null)}
          tone="danger"
          title={`Delete ${count} ${count === 1 ? 'person' : 'people'}?`}
          body={`Their calls, recordings, transcripts, summaries and saved answers are removed. The calls stay as rows with no name or number, so your totals don’t change. A person on your do-not-call list stays on it. This can’t be undone. When you pick everyone who matches, we delete up to ${BULK_DELETE_MAX} at a time.`}
          confirmLabel="Delete"
          busy={saving}
          onConfirm={() => void runBulk('delete')}
        />
      </PageMain>
    </AppShell>
  );
}

function LoadError({ error, context, onRetry, retrying }: { error: unknown; context: string; onRetry: () => void; retrying: boolean }) {
  const online = useOnline();
  if (!online) return <ErrorState variant="offline" onRetry={onRetry} retrying={retrying} />;
  const message = toUserMessage(error, context);
  return <ErrorState title={message.title} cause={message.detail} onRetry={onRetry} retrying={retrying} />;
}
