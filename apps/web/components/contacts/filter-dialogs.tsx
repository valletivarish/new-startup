'use client';

/** The small dialogs of the Contacts list: a tag or list for many people, saving a filter, taking one away. */

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { toUserMessage } from '@/lib/errors';
import { addView, contactsKey, deleteView, type BulkAction, type ContactFilter } from './api';

export function BulkValueDialog({
  action,
  count,
  lists,
  busy,
  onClose,
  onRun,
}: {
  action: Exclude<BulkAction, 'delete'>;
  count: number;
  lists: { id: string; name: string }[];
  busy: boolean;
  onClose: () => void;
  onRun: (value: string) => void;
}) {
  const [value, setValue] = useState('');
  const tag = action.endsWith('tag');
  const title = { add_tag: 'Add a tag', remove_tag: 'Remove a tag', add_to_list: 'Add to a list', remove_from_list: 'Remove from a list' }[action];
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            For {count} {count === 1 ? 'person' : 'people'}.
          </DialogDescription>
        </DialogHeader>
        {tag ? (
          <Field label="Tag" hint="Up to 40 characters. Hot and hot are the same tag.">
            <Input value={value} onChange={(e) => setValue(e.target.value)} maxLength={40} autoComplete="off" />
          </Field>
        ) : (
          <Field label="List">
            <Select value={value} onChange={(e) => setValue(e.target.value)}>
              <option value="">Pick a list</option>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <DialogFooter>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={busy} disabled={!value.trim()} onClick={() => onRun(value.trim())}>
            {title}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Takes a saved filter away: one small select and a confirm, so the list of filters doesn't grow for ever. */
export function ManageViews({ views }: { views: { id: string; name: string }[] }) {
  const queryClient = useQueryClient();
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Select
        value=""
        aria-label="Delete a saved filter"
        className="sm:w-52"
        onChange={(e) => setTarget(views.find((v) => v.id === e.target.value) ?? null)}
      >
        <option value="">Delete a saved filter</option>
        {views.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
      </Select>
      <ConfirmDialog
        open={target !== null}
        onOpenChange={(open) => !open && !busy && setTarget(null)}
        tone="danger"
        title={`Delete the filter “${target?.name ?? ''}”?`}
        body="The filter is removed for everyone in your company. No one in Contacts changes."
        confirmLabel="Delete filter"
        busy={busy}
        onConfirm={async () => {
          if (!target) return;
          setBusy(true);
          try {
            await deleteView(target.id);
            void queryClient.invalidateQueries({ queryKey: [...contactsKey, 'views'] });
            setTarget(null);
          } catch (e) {
            toast.error(toUserMessage(e, 'delete this filter').detail);
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}


export function SaveFilterDialog({ filter, onClose }: { filter: ContactFilter; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    if (!name.trim()) return setError('Give the filter a name.');
    setBusy(true);
    try {
      await addView(name.trim(), filter);
      void queryClient.invalidateQueries({ queryKey: [...contactsKey, 'views'] });
      toast.success('Filter saved');
      onClose();
    } catch (e) {
      setError(toUserMessage(e, 'save this filter').detail);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Save this filter</DialogTitle>
          <DialogDescription>Everyone in your company can use it from Saved filters.</DialogDescription>
        </DialogHeader>
        <Field label="Name" error={error}>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" />
        </Field>
        <DialogFooter>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void save()}>
            Save filter
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
