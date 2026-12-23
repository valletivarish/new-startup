'use client';

/**
 * Calling numbers (platform owner only, 04 F3): add a number, give it to a workspace, take it back, release it, and see how
 * each is doing over the last day. Customers never see the carrier: they see "your calling number". Nothing here is mock data.
 */

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Phone, Plus } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Field, Input, Select } from '@/components/ui/input';
import { PageHeader, PageMain } from '@/components/ui/page-header';
import { SkeletonRows } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { ListCell, ListRow, ListRowPrimary, ListRows } from '@/components/ui/strip';
import { call } from '@/lib/api';
import { toUserMessage } from '@/lib/errors';
import { formatPhone, formatWhen } from '@/lib/format';
import { useMe } from '@/lib/use-me';
import { adminOrganizations } from '@/lib/support-api';

interface NumberRow {
  id: string;
  number: string;
  provider: 'plivo' | 'exotel';
  label: string;
  status: 'active' | 'released';
  organizationId: string | null;
  organizationName: string | null;
  agentId: string | null;
  createdAt: string;
  releasedAt: string | null;
  health: { calls: number; connected: number; trouble: number; periodHours: number };
}

const key = ['admin-numbers'] as const;
const send = (path: string, method: string, body?: unknown) => call<NumberRow>(`/backend/platform/numbers${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });

export default function AdminNumbersPage() {
  const me = useMe();
  const queryClient = useQueryClient();
  const allowed = me.data?.isPlatformAdmin === true;
  const numbers = useQuery({ queryKey: key, queryFn: () => call<{ numbers: NumberRow[] }>('/backend/platform/numbers'), enabled: allowed });
  const [adding, setAdding] = useState(false);
  const [assigning, setAssigning] = useState<NumberRow | null>(null);
  const [releasing, setReleasing] = useState<NumberRow | null>(null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: key });

  const release = useMutation({
    mutationFn: () => send(`/${releasing!.id}/release`, 'POST'),
    onSuccess: () => {
      setReleasing(null);
      refresh();
    },
    onError: (e) => {
      setReleasing(null);
      toast.error(toUserMessage(e, 'release this number').detail);
    },
  });

  return (
    <AppShell profile={me.data ?? null} title="Calling numbers">
      <PageMain>
        <PageHeader
          title="Calling numbers"
          description="The numbers calls go out from and come in on. A number with no workspace is shared by everyone."
          actions={
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden strokeWidth={1.5} />
              Add a number
            </Button>
          }
        />
        {numbers.isError ? (
          <ErrorState title={toUserMessage(numbers.error, 'load the numbers').title} cause={toUserMessage(numbers.error, 'load the numbers').detail} onRetry={() => void numbers.refetch()} retrying={numbers.isFetching} />
        ) : !numbers.data ? (
          <SkeletonRows rows={4} />
        ) : numbers.data.numbers.length === 0 ? (
          <EmptyState icon={<Phone />} title="No numbers yet" description="Until you add one, calls use the numbers set up on the server." />
        ) : (
          <ListRows aria-label="Calling numbers" columns="minmax(0,1.2fr) minmax(0,1fr) auto auto" header={<><span>Number</span><span>Given to</span><span>Last day</span><span>Status</span></>}>
            {numbers.data.numbers.map((n) => (
              <ListRow key={n.id}>
                <ListRowPrimary title={formatPhone(n.number.startsWith('+') ? n.number : `+${n.number}`)} meta={[n.label, n.provider === 'plivo' ? 'Plivo' : 'Exotel', n.releasedAt ? `Released ${formatWhen(n.releasedAt)}` : null].filter(Boolean).join(' · ')} />
                <ListCell kind="meta" className="truncate">
                  {n.organizationName ?? 'Shared by everyone'}
                </ListCell>
                <ListCell kind="meta">{n.health.calls === 0 ? 'No calls' : `${n.health.calls} calls, ${n.health.connected} connected${n.health.trouble ? `, ${n.health.trouble} with trouble` : ''}`}</ListCell>
                <ListCell kind="tag">
                  <span className="flex flex-wrap items-center justify-end gap-2">
                    <StatusBadge tone={n.status === 'active' ? 'success' : 'neutral'}>{n.status === 'active' ? 'In use' : 'Released'}</StatusBadge>
                    {n.status === 'active' ? (
                      <>
                        <Button variant="tertiary" size="sm" onClick={() => setAssigning(n)}>
                          Give to…
                        </Button>
                        <Button variant="tertiary" size="sm" onClick={() => setReleasing(n)}>
                          Release
                        </Button>
                      </>
                    ) : null}
                  </span>
                </ListCell>
              </ListRow>
            ))}
          </ListRows>
        )}
        {adding ? <AddNumber onClose={() => setAdding(false)} onDone={refresh} /> : null}
        {assigning ? <Assign row={assigning} onClose={() => setAssigning(null)} onDone={refresh} /> : null}
        <ConfirmDialog
          open={releasing !== null}
          onOpenChange={(o) => !o && !release.isPending && setReleasing(null)}
          tone="real-world"
          title="Release this number?"
          body="It stops ringing anyone and calls stop going out from it. Anyone who rings it hears that the number isn’t in use."
          confirmLabel="Release number"
          busy={release.isPending}
          onConfirm={() => release.mutate()}
        />
      </PageMain>
    </AppShell>
  );
}

function AddNumber({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [number, setNumber] = useState('');
  const [provider, setProvider] = useState<'plivo' | 'exotel'>('plivo');
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');
  const add = useMutation({
    mutationFn: () => send('', 'POST', { number: number.trim(), provider, ...(label.trim() ? { label: label.trim() } : {}) }),
    onSuccess: () => {
      onDone();
      onClose();
    },
    onError: (e) => setError(toUserMessage(e, 'add this number').detail),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && !add.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a number</DialogTitle>
          <DialogDescription>The number must already be bought from the carrier you pick.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Number" hint="With the country code, like +919876543210" error={error}>
            <Input value={number} onChange={(e) => setNumber(e.target.value)} inputMode="tel" autoComplete="off" />
          </Field>
          <Field label="Carrier">
            <Select value={provider} onChange={(e) => setProvider(e.target.value as 'plivo' | 'exotel')}>
              <option value="plivo">Plivo</option>
              <option value="exotel">Exotel</option>
            </Select>
          </Field>
          <Field label="Label (optional)">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={100} autoComplete="off" />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="secondary" disabled={add.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={add.isPending} disabled={!number.trim()} onClick={() => add.mutate()}>
            Add number
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Assign({ row, onClose, onDone }: { row: NumberRow; onClose: () => void; onDone: () => void }) {
  const orgs = useQuery({ queryKey: ['admin-numbers-orgs'], queryFn: adminOrganizations });
  const [orgId, setOrgId] = useState(row.organizationId ?? '');
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: () => send(`/${row.id}`, 'PATCH', { organizationId: orgId || null, ...(orgId ? {} : { agentId: null }) }),
    onSuccess: () => {
      onDone();
      onClose();
    },
    onError: (e) => setError(toUserMessage(e, 'save this').detail),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Give this number to a workspace</DialogTitle>
          <DialogDescription>Calls to it go to that workspace. Leave it empty to put the number back in the shared pool.</DialogDescription>
        </DialogHeader>
        <Field label="Workspace" error={error}>
          <Select value={orgId} onChange={(e) => setOrgId(e.target.value)} disabled={!orgs.data}>
            <option value="">Shared by everyone</option>
            {(orgs.data?.organizations ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </Select>
        </Field>
        <DialogFooter>
          <Button variant="secondary" disabled={save.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
