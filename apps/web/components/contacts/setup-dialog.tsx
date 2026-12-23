'use client';

/** Lists (G6) and the company's own fields (G5): what people can be grouped by and what an assistant can say about them. */

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { toUserMessage } from '@/lib/errors';
import { addField, addList, contactsKey, deleteField, deleteList, listFields, listLists, renameList, type ContactField, type FieldType } from './api';

const TYPE_LABEL: Record<FieldType, string> = { text: 'Text', number: 'Number', date: 'Date', boolean: 'Yes or no', choice: 'Choice' };

/** "Plan type" gives "plan_type": the name kept for an assistant to use. */
export const keyOf = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'f_$1')
    .slice(0, 40);

export function SetupDialog({ open, onOpenChange, can }: { open: boolean; onOpenChange: (open: boolean) => void; can: (p: string) => boolean }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(40rem,calc(100vw-2rem))] grid-cols-[minmax(0,1fr)] [&_li>span]:min-w-0 [&_li>span]:break-words">
        <DialogHeader>
          <DialogTitle>Lists and fields</DialogTitle>
          <DialogDescription>Lists group people. Fields hold what you know about each person, and an assistant can say it on a call.</DialogDescription>
        </DialogHeader>
        <Lists can={can} />
        <Fields can={can} />
      </DialogContent>
    </Dialog>
  );
}

function useDone() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: contactsKey });
}

function Lists({ can }: { can: (p: string) => boolean }) {
  const done = useDone();
  const lists = useQuery({ queryKey: [...contactsKey, 'lists'], queryFn: listLists });
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<{ id: string; name: string; count: number } | null>(null);
  const fail = (what: string) => (e: unknown) => toast.error(toUserMessage(e, what).detail);

  const add = useMutation({
    mutationFn: () => addList(name.trim()),
    onSuccess: () => {
      setName('');
      done();
    },
    onError: fail('add this list'),
  });
  const rename = useMutation({
    mutationFn: () => renameList(renaming!.id, renaming!.name.trim()),
    onSuccess: () => {
      setRenaming(null);
      done();
    },
    onError: fail('rename this list'),
  });
  const remove = useMutation({
    mutationFn: () => deleteList(removing!.id),
    onSuccess: () => {
      setRemoving(null);
      done();
    },
    onError: (e) => {
      setRemoving(null);
      fail('delete this list')(e);
    },
  });

  return (
    <section aria-labelledby="lists-h" className="grid gap-3">
      <h3 id="lists-h" className="m-0 text-label font-medium text-text">
        Lists
      </h3>
      {lists.isError ? <p className="m-0 text-text-2">Couldn’t load your lists. Close this and try again.</p> : null}
      {lists.data?.items.length === 0 ? <p className="m-0 text-meta text-text-3">No lists yet.</p> : null}
      <ul className="m-0 grid list-none gap-2 p-0">
        {lists.data?.items.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-2">
            {renaming?.id === l.id ? (
              <form
                className="flex flex-1 gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (renaming.name.trim()) rename.mutate();
                }}
              >
                <Input aria-label="List name" value={renaming.name} onChange={(e) => setRenaming({ id: l.id, name: e.target.value })} maxLength={80} />
                <Button type="submit" loading={rename.isPending}>
                  Save
                </Button>
                <Button type="button" variant="secondary" onClick={() => setRenaming(null)}>
                  Cancel
                </Button>
              </form>
            ) : (
              <>
                <span className="text-body text-text">
                  {l.name} <span className="text-text-3">· {l.count} {l.count === 1 ? 'person' : 'people'}</span>
                </span>
                <span className="flex flex-wrap gap-2">
                  {can('campaigns.create') && l.count > 0 ? (
                    <Button asChild variant="tertiary" size="sm">
                      <Link href={`/campaigns?new=${l.id}`}>Call this list</Link>
                    </Button>
                  ) : null}
                  {can('contacts.update') ? (
                    <Button variant="tertiary" size="sm" onClick={() => setRenaming({ id: l.id, name: l.name })}>
                      Rename
                    </Button>
                  ) : null}
                  {can('contacts.delete') ? (
                    <Button variant="tertiary" size="sm" onClick={() => setRemoving(l)}>
                      Delete
                    </Button>
                  ) : null}
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      {can('contacts.create') ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) add.mutate();
          }}
        >
          <Input aria-label="New list name" placeholder="New list name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          <Button type="submit" loading={add.isPending} disabled={!name.trim()}>
            Add list
          </Button>
        </form>
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && !remove.isPending && setRemoving(null)}
        tone="danger"
        title={`Delete the list “${removing?.name ?? ''}”?`}
        body={`The list goes. The ${removing?.count ?? 0} ${removing?.count === 1 ? 'person stays' : 'people stay'} in Contacts.`}
        confirmLabel="Delete list"
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </section>
  );
}

function Fields({ can }: { can: (p: string) => boolean }) {
  const done = useDone();
  const fields = useQuery({ queryKey: [...contactsKey, 'fields'], queryFn: listFields });
  const [label, setLabel] = useState('');
  const [type, setType] = useState<FieldType>('text');
  const [options, setOptions] = useState('');
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState<ContactField | null>(null);

  const add = useMutation({
    mutationFn: () =>
      addField({ key: keyOf(label), label: label.trim(), type, ...(type === 'choice' ? { options: options.split(',').map((o) => o.trim()).filter(Boolean) } : {}) }),
    onSuccess: () => {
      setLabel('');
      setOptions('');
      setError('');
      done();
    },
    onError: (e) => setError(toUserMessage(e, 'add this field').detail),
  });
  const remove = useMutation({
    mutationFn: () => deleteField(removing!.id),
    onSuccess: () => {
      setRemoving(null);
      done();
    },
    onError: (e) => {
      // The server names the published versions that still use it.
      setRemoving(null);
      toast.error(toUserMessage(e, 'delete this field').detail);
    },
  });

  return (
    <section aria-labelledby="fields-h" className="grid gap-3">
      <h3 id="fields-h" className="m-0 text-label font-medium text-text">
        Your own fields
      </h3>
      {fields.data?.items.length === 0 ? <p className="m-0 text-meta text-text-3">No fields yet. A field is a detail you save about each person, such as Plan or City. An assistant can use it in a call.</p> : null}
      <ul className="m-0 grid list-none gap-2 p-0">
        {fields.data?.items.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-body text-text">
              {f.label} <span className="text-text-3">· {TYPE_LABEL[f.type]}</span>
            </span>
            {can('contacts.delete') ? (
              <Button variant="tertiary" size="sm" onClick={() => setRemoving(f)}>
                Delete
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {can('contacts.create') ? (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!keyOf(label)) return setError('Give the field a name.');
            add.mutate();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Field name" error={error}>
              <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} autoComplete="off" />
            </Field>
            <Field label="Kind">
              <Select value={type} onChange={(e) => setType(e.target.value as FieldType)}>
                {(Object.keys(TYPE_LABEL) as FieldType[]).map((t) => (
                  <option key={t} value={t}>
                    {TYPE_LABEL[t]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {type === 'choice' ? (
            <Field label="Choices" hint="Separate them with commas. At least two.">
              <Input value={options} onChange={(e) => setOptions(e.target.value)} autoComplete="off" />
            </Field>
          ) : null}
          <div>
            <Button type="submit" loading={add.isPending} disabled={!label.trim()}>
              Add field
            </Button>
          </div>
        </form>
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && !remove.isPending && setRemoving(null)}
        tone="danger"
        title={`Delete the field “${removing?.label ?? ''}”?`}
        body="What you saved in it is removed from every person. An assistant that says it on a call must stop first, and we’ll tell you which one."
        confirmLabel="Delete field"
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </section>
  );
}
