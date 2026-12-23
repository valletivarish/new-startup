'use client';

/** Actions: what an assistant may look up or change in your own system during a call. The list, with add, edit, test and delete. */

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FlaskConical, Pencil, Plug, Plus, Trash2 } from 'lucide-react';
import { sayOf } from '@/components/assistants/assistants-api';
import { SectionHead } from '@/components/settings/sections';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { IconButton } from '@/components/ui/icon-button';
import { SkeletonRows } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { ListCell, ListRow, ListRowPrimary, ListRows } from '@/components/ui/strip';
import { toUserMessage } from '@/lib/errors';
import { formatWhen } from '@/lib/format';
import { ActionDialog } from './action-form';
import { ActionTestPanel } from './action-test';
import { ACTIONS_KEY, deleteAction, listActions, type WebAction } from './api';
import { KIND_LABEL, OUTCOME_LABEL, OUTCOME_TONE, deleteActionBody, outcomeKey, plainName, usedByText } from './words';

type Can = (permission: string) => boolean;

export function ActionsPart({ can }: { can: Can }) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ACTIONS_KEY, queryFn: listActions });
  const [editing, setEditing] = useState<WebAction | 'new' | null>(null);
  const [testing, setTesting] = useState<WebAction | null>(null);
  const [deleting, setDeleting] = useState<WebAction | null>(null);
  const remove = useMutation({
    mutationFn: (a: WebAction) => deleteAction(a.id),
    onSuccess: (_, a) => {
      toast.success(a.usedBy.length ? `Deleted “${plainName(a.name)}”. Assistants that used it no longer have it.` : `Deleted “${plainName(a.name)}”.`);
      setDeleting(null);
      void queryClient.invalidateQueries({ queryKey: ACTIONS_KEY });
    },
  });
  const actions = query.data?.actions ?? [];
  const mayEdit = can('integrations.update');
  return (
    <section aria-labelledby="actions-head" className="space-y-4">
      <SectionHead
        id="actions-head"
        title="Actions"
        count={query.data ? actions.length : undefined}
        description="An action lets an assistant look something up, or change something, in your own system during a call. Add it to an assistant on its Set up page. Your programmer can set this up."
        actions={
          can('integrations.create') ? (
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden strokeWidth={1.5} />
              Add an action
            </Button>
          ) : null
        }
      />
      {query.isError && !query.data ? (
        <ErrorState
          title={toUserMessage(query.error, 'load your actions').title}
          cause={toUserMessage(query.error, 'load your actions').detail}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : !query.data ? (
        <SkeletonRows rows={3} />
      ) : actions.length === 0 ? (
        <EmptyState
          headingLevel={3}
          className="rounded-card border border-border bg-canvas"
          icon={<Plug aria-hidden strokeWidth={1.5} />}
          title="No actions yet"
          description="An action lets the assistant look something up or update a record in your own system during a call."
          action={
            can('integrations.create') ? (
              <Button onClick={() => setEditing('new')}>
                <Plus aria-hidden strokeWidth={1.5} />
                Add an action
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ListRows
          aria-labelledby="actions-head"
          columns="minmax(0,1.6fr) auto minmax(0,1fr) minmax(0,1fr) auto"
          header={
            <>
              <span>Action</span>
              <span>What it does</span>
              <span>Used by</span>
              <span>Last run</span>
              <span className="sr-only">Actions</span>
            </>
          }
        >
          {actions.map((a) => {
            const last = a.lastRun ? outcomeKey({ outcome: a.lastRun.status, status: a.lastRun.status }) : null;
            return (
              <ListRow key={a.id}>
                <ListRowPrimary title={plainName(a.name)} meta={a.description} wrapMeta onOpen={mayEdit ? () => setEditing(a) : undefined} />
                <ListCell kind="tag">
                  <StatusBadge tone={a.kind === 'write' ? 'warning' : 'neutral'}>{KIND_LABEL[a.kind]}</StatusBadge>
                </ListCell>
                <ListCell className="text-meta">{usedByText(a.usedBy)}</ListCell>
                <ListCell className="text-meta">
                  {a.lastRun ? (
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {last ? <StatusBadge tone={OUTCOME_TONE[last]}>{OUTCOME_LABEL[last]}</StatusBadge> : null}
                      <span className="tabular-nums">{formatWhen(a.lastRun.at)}</span>
                    </span>
                  ) : (
                    'Not run yet'
                  )}
                </ListCell>
                <ListCell kind="actions">
                  {mayEdit ? (
                    <>
                      <IconButton size="sm" variant="quiet" label={`Test ${plainName(a.name)}`} onClick={() => setTesting(a)}>
                        <FlaskConical aria-hidden strokeWidth={1.5} />
                      </IconButton>
                      <IconButton size="sm" variant="quiet" label={`Edit ${plainName(a.name)}`} onClick={() => setEditing(a)}>
                        <Pencil aria-hidden strokeWidth={1.5} />
                      </IconButton>
                    </>
                  ) : null}
                  {can('integrations.delete') ? (
                    <IconButton
                      size="sm"
                      variant="quiet"
                      label={`Delete ${plainName(a.name)}`}
                      onClick={() => {
                        remove.reset();
                        setDeleting(a);
                      }}
                    >
                      <Trash2 aria-hidden strokeWidth={1.5} />
                    </IconButton>
                  ) : null}
                </ListCell>
              </ListRow>
            );
          })}
        </ListRows>
      )}
      {editing ? <ActionDialog key={editing === 'new' ? 'new' : editing.id} action={editing} canTest={mayEdit} onClose={() => setEditing(null)} /> : null}
      <Dialog open={testing !== null} onOpenChange={(o) => !o && setTesting(null)}>
        <DialogContent className="w-[min(40rem,calc(100vw-2rem))]">
          {testing ? (
            <>
              <DialogHeader>
                <DialogTitle>Test “{plainName(testing.name)}”</DialogTitle>
                <DialogDescription>{KIND_LABEL[testing.kind]}. This uses the saved action.</DialogDescription>
              </DialogHeader>
              <ActionTestPanel inputs={testing.inputs} uses={testing.url.includes('{callerNumber}') || testing.inputs.some((i) => i.name === 'callerNumber')} kind={testing.kind} needsSave={false} resolve={() => Promise.resolve(testing)} />
            </>
          ) : null}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && !remove.isPending && setDeleting(null)}
        tone="danger"
        title={`Delete “${deleting ? plainName(deleting.name) : ''}”?`}
        body={deleting ? deleteActionBody(deleting) : ''}
        confirmLabel="Delete action"
        busy={remove.isPending}
        error={remove.isError ? sayOf(remove.error, 'delete the action') : null}
        onConfirm={() => deleting && remove.mutate(deleting)}
      />
    </section>
  );
}
