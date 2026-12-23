'use client';

/**
 * Upload a spreadsheet of people (G2). Copies the candidate upload (features/sources/panels/import-csv): choose a file, see what
 * it makes of the columns and change it, preview before anything is added, tick that it is OK to call them, then add.
 * A long file keeps going on the server, so closing this is safe and the progress is read from there.
 */

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, TriangleAlert, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FileInput, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { toUserMessage } from '@/lib/errors';
import { useMe } from '@/lib/use-me';
import {
  addField,
  confirmImport,
  contactsKey,
  getImport,
  listFields,
  previewImport,
  skippedRowsUrl,
  uploadImport,
  type ImportPreview,
  type ImportProgress,
  type UploadedImport,
} from './api';
import { keyOf } from './setup-dialog';

const MAX_BYTES = 10 * 1024 * 1024;
const BASE_TARGETS: [string, string][] = [
  ['name', 'Name'],
  ['phone', 'Mobile number'],
  ['email', 'Email'],
  ['language', 'Language'],
  ['timeZone', 'Time zone'],
  ['tags', 'Tags'],
];
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

export function ImportDialog({ open, onOpenChange, lists }: { open: boolean; onOpenChange: (open: boolean) => void; lists: { id: string; name: string }[] }) {
  const queryClient = useQueryClient();
  const fields = useQuery({ queryKey: [...contactsKey, 'fields'], queryFn: listFields });
  const [busy, setBusy] = useState<'upload' | 'preview' | 'add' | null>(null);
  const [error, setError] = useState<{ title: string; detail?: string } | null>(null);
  const [uploaded, setUploaded] = useState<UploadedImport | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [okToCall, setOkToCall] = useState(false);
  const myName = useMe().data?.user.name ?? 'your team';
  const [listId, setListId] = useState('');
  const [started, setStarted] = useState<ImportProgress | null>(null);

  // While the server adds the people, read its progress.
  const progress = useQuery({
    queryKey: [...contactsKey, 'import', started?.id],
    queryFn: () => getImport(started!.id),
    enabled: started !== null && started.status === 'running',
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 1500 : false),
    initialData: started ?? undefined,
  });
  const current = progress.data ?? started;
  useEffect(() => {
    if (current && current.status !== 'running') void queryClient.invalidateQueries({ queryKey: contactsKey });
  }, [current?.status, queryClient]);

  const fail = (e: unknown, what: string) => {
    const m = toUserMessage(e, what);
    setError({ title: m.title, detail: m.detail });
  };

  async function choose(file: File | null) {
    setError(null);
    setPreview(null);
    setUploaded(null);
    if (!file) return;
    if (file.size > MAX_BYTES) return setError({ title: 'That file is bigger than 10 MB.', detail: 'Split it into smaller files and upload them one at a time.' });
    setBusy('upload');
    try {
      const up = await uploadImport(file.name, await file.text());
      setUploaded(up);
      setMapping(Object.fromEntries(up.columns.map((c) => [c.name, c.target ?? 'ignore'])));
    } catch (e) {
      fail(e, 'read this file');
    } finally {
      setBusy(null);
    }
  }

  // A first-time customer has no own fields yet; make one from the column so the values are kept (G5).
  async function makeField(column: string) {
    setError(null);
    try {
      const f = await addField({ key: keyOf(column), label: column.trim().slice(0, 60) || column, type: 'text' });
      await queryClient.invalidateQueries({ queryKey: [...contactsKey, 'fields'] });
      setMapping((m) => ({ ...m, [column]: `field:${f.key}` }));
      setPreview(null);
    } catch (e) {
      fail(e, 'create this field');
    }
  }

  async function check() {
    if (!uploaded) return;
    setBusy('preview');
    setError(null);
    try {
      setPreview(await previewImport(uploaded.id, mapping));
    } catch (e) {
      setPreview(null);
      fail(e, 'check this file');
    } finally {
      setBusy(null);
    }
  }

  async function add() {
    if (!uploaded || !preview) return;
    setBusy('add');
    setError(null);
    try {
      setStarted(await confirmImport(uploaded.id, { agreed: okToCall, ...(okToCall ? { wording: `Confirmed by ${myName} when uploading ${uploaded.fileName}` } : {}), listId: listId || null }));
    } catch (e) {
      fail(e, 'add these people');
    } finally {
      setBusy(null);
    }
  }

  const adding = preview ? preview.ready + preview.existing : 0;
  const finished = current && current.status !== 'running';
  const phoneChosen = Object.values(mapping).includes('phone');

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="w-[min(52rem,calc(100vw-2rem))]">
        <DialogHeader>
          <DialogTitle>Upload a spreadsheet</DialogTitle>
          <DialogDescription>
            One person on each row, up to 10 MB and 10,000 rows. A number that is already in Contacts updates that person, and an empty cell never erases what you have.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {!started ? (
            <Field label="Your spreadsheet" hint="Excel or Google Sheets: save it as CSV first. In Excel, choose File, Save As, then CSV. In Google Sheets, choose File, Download, then Comma-separated values. The first row names the columns.">
              <FileInput
                accept=".csv,.tsv,text/csv,text/tab-separated-values,text/plain"
                variant="dropzone"
                onFileChange={(file) => void choose(file)}
                buttonLabel="Choose a file"
                emptyLabel="Drop a file here, or choose one"
              />
            </Field>
          ) : null}
          {error ? (
            <Alert kind="error" title={error.title}>
              {error.detail}
            </Alert>
          ) : null}

          {uploaded && !started ? (
            <div className="grid gap-3">
              <p className="m-0 text-label font-medium text-text">
                {plural(uploaded.totalRows, 'row', 'rows')} in {uploaded.fileName}. Tell us what each column is.
              </p>
              <div className="overflow-x-auto rounded-card-sm border border-border">
                <table className="w-full border-collapse text-left text-body">
                  <thead>
                    <tr className="border-b border-border bg-subtle text-caption font-medium text-text-3">
                      <th scope="col" className="px-3 py-2.5 font-medium">
                        Column in your file
                      </th>
                      <th scope="col" className="hidden px-3 py-2.5 font-medium sm:table-cell">
                        First rows
                      </th>
                      <th scope="col" className="px-3 py-2.5 font-medium">
                        Save it as
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {uploaded.columns.map((c) => (
                      <tr key={c.name}>
                        <td className="px-3 py-2 align-middle font-medium text-text">{c.name}</td>
                        <td className="hidden max-w-[16rem] truncate px-3 sm:table-cell py-2 align-middle text-meta text-text-3">
                          {uploaded.sample.slice(0, 3).map((r) => r[c.name]).filter(Boolean).join(' · ')}
                        </td>
                        <td className="px-3 py-2 align-middle">
                          <Select
                            aria-label={`What ${c.name} is`}
                            value={mapping[c.name] ?? 'ignore'}
                            onChange={(e) => {
                              if (e.target.value === 'new') return void makeField(c.name);
                              setMapping({ ...mapping, [c.name]: e.target.value });
                              setPreview(null);
                            }}
                          >
                            <option value="ignore">Don’t use</option>
                            {BASE_TARGETS.map(([value, label]) => (
                              <option key={value} value={value}>
                                {label}
                              </option>
                            ))}
                            {(fields.data?.items ?? []).map((f) => (
                              <option key={f.key} value={`field:${f.key}`}>
                                {f.label} (your field)
                              </option>
                            ))}
                            <option value="new">Make a field from this column</option>
                          </Select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!phoneChosen ? <Alert kind="warning" title="Choose which column has the mobile number." /> : null}
            </div>
          ) : null}

          {preview && !started ? (
            <div className="grid gap-4">
              <p className="m-0 text-label font-medium tabular-nums text-text">
                {[
                  `${plural(preview.ready, 'new person', 'new people')} ready`,
                  preview.existing ? `${preview.existing.toLocaleString('en-IN')} already in Contacts` : null,
                  preview.needsFixing ? `${preview.needsFixing.toLocaleString('en-IN')} need fixing` : null,
                  preview.blocked ? `${preview.blocked.toLocaleString('en-IN')} on your do-not-call list` : null,
                  preview.repeated ? `${preview.repeated.toLocaleString('en-IN')} skipped, the same number comes again later` : null,
                ]
                  .filter(Boolean)
                  .join(', ')}
              </p>
              {preview.rows.length > 0 ? (
                <ul className="m-0 grid list-none gap-1.5 p-0">
                  {preview.rows.map((r) => (
                    <li key={r.row} className="flex items-start gap-2 text-meta text-status-danger-text">
                      <TriangleAlert aria-hidden strokeWidth={1.75} className="mt-px size-4 shrink-0" />
                      <span>
                        Row {r.row}: {r.reason}
                      </span>
                    </li>
                  ))}
                  {preview.needsFixing + preview.blocked > preview.rows.length ? (
                    <li className="text-meta text-text-3">Only the first {preview.rows.length} are shown. The full list comes after you add the people.</li>
                  ) : null}
                </ul>
              ) : null}
              {adding > 0 ? (
                <div className="grid gap-4 rounded-card-sm border border-border p-4">
                  <div className="grid gap-1">
                    <Checkbox label="They are my customers or applied to us, and expect this call" checked={okToCall} onChange={(e) => setOkToCall(e.target.checked)} />
                    <p className="m-0 pl-7 text-meta text-text-3">
                      Tick it for everyone in this file, only if it is true. Leave it empty and they are added, but we won’t call them until someone says yes. We keep the date and who said so.
                    </p>
                  </div>
                  <Field label="Add them to a list (optional)">
                    <Select value={listId} onChange={(e) => setListId(e.target.value)}>
                      <option value="">No list</option>
                      {lists.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              ) : (
                <Alert kind="warning" title="No one can be added yet" />
              )}
            </div>
          ) : null}

          {current ? (
            <div className="grid gap-2" role="status">
              {current.status === 'running' ? (
                <>
                  <p className="m-0 text-label font-medium text-text">
                    Adding people: {current.percent}% ({current.processedRows.toLocaleString('en-IN')} of {current.totalRows.toLocaleString('en-IN')} rows)
                  </p>
                  <progress className="h-2 w-full" max={100} value={current.percent} aria-label="Rows added" />
                  <p className="m-0 text-meta text-text-3">You can close this. It keeps going, and the people show up in Contacts as they are added.</p>
                </>
              ) : current.status === 'failed' ? (
                <Alert kind="error" title="The upload stopped">
                  {current.error ?? 'The people added so far are saved. Upload the file again to finish.'}
                </Alert>
              ) : (
                <p className="m-0 flex items-center gap-2 text-label font-medium text-status-success-text">
                  <CircleCheck aria-hidden strokeWidth={1.75} className="size-4" />
                  Added {plural(current.created, 'person', 'people')}, updated {current.updated.toLocaleString('en-IN')}
                  {current.skipped ? `, skipped ${current.skipped.toLocaleString('en-IN')}` : ''}.
                </p>
              )}
              {finished && current.skipped > 0 ? (
                <p className="m-0 text-meta">
                  <a href={skippedRowsUrl(current.id)} download className="font-medium text-text underline underline-offset-4">
                    Download the skipped rows
                  </a>{' '}
                  with the row number and the reason.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="secondary" disabled={busy !== null} onClick={() => onOpenChange(false)}>
            {finished || started ? 'Close' : 'Cancel'}
          </Button>
          {!started && uploaded ? (
            <Button variant="secondary" loading={busy === 'preview'} disabled={!phoneChosen || busy === 'add'} onClick={() => void check()}>
              Preview
            </Button>
          ) : null}
          {!started && preview && adding > 0 ? (
            <Button
              loading={busy === 'add'}
              disabled={busy === 'preview'}
              onClick={() => void add()}
            >
              <Upload aria-hidden strokeWidth={1.5} />
              Add {plural(adding, 'person', 'people')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
