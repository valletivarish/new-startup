'use client';

/**
 * One document, opened: rename it, replace the file, see its history and go back to an older
 * version, read it again, or remove it. The old text keeps answering calls until a new one is ready.
 */

import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { History, RotateCw, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FileInput, Input, formatBytes } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { messageText, toUserMessage } from '@/lib/errors';
import { formatWhen } from '@/lib/format';
import { ACCEPT_DOCUMENT, fileToBase64, resolveUploadContentType } from '@/lib/upload';
import type { KnowledgeDocument } from '@/lib/api';
import { listVersions, renameDocument, replaceDocument, restoreVersion, type VersionRow } from './api';
import { REPLACE_NOTE, SAME_FILE, changeWords, nameForFile } from './words';

export interface DocumentPerms {
  update: boolean;
  reindex: boolean;
  delete: boolean;
}

export function DocumentDetails({
  doc,
  perms,
  onClose,
  onChanged,
  onReread,
  onRemove,
  rereading,
}: {
  doc: KnowledgeDocument;
  perms: DocumentPerms;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  onReread: () => void;
  onRemove: () => void;
  rereading: boolean;
}) {
  const queryClient = useQueryClient();
  const key = ['knowledge', 'versions', doc.id];
  const versions = useQuery({ queryKey: key, queryFn: () => listVersions(doc.id) });
  const [name, setName] = useState(doc.name);
  const [renaming, setRenaming] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [replacing, setReplacing] = useState(false);
  const [replaceError, setReplaceError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<number | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [asking, setAsking] = useState<VersionRow | null>(null);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: key });
    await onChanged();
  };

  async function rename(event: FormEvent) {
    event.preventDefault();
    const next = name.trim();
    if (!next) return setNameError('Give it a name.');
    setRenaming(true);
    setNameError(null);
    try {
      await renameDocument(doc.id, next);
      toast.success('Renamed.');
      await onChanged();
    } catch (e) {
      setNameError(messageText(toUserMessage(e, 'rename it')));
    } finally {
      setRenaming(false);
    }
  }

  async function replace(event: FormEvent) {
    event.preventDefault();
    if (!file) return setReplaceError('Choose the new file first.');
    setReplacing(true);
    setReplaceError(null);
    try {
      const newName = nameForFile(doc.name, file.name);
      const out = await replaceDocument(doc.id, {
        name: newName,
        contentType: resolveUploadContentType(file),
        content: await fileToBase64(file),
        contentEncoding: 'base64',
      });
      if (out.unchanged) toast.info(SAME_FILE, { description: 'Nothing was changed.' });
      else toast.success('Replaced.', { description: newName === doc.name ? REPLACE_NOTE : `It is now called ${newName}, to match the new file. ${REPLACE_NOTE}` });
      setFile(null);
      setFileKey((k) => k + 1);
      await refresh();
    } catch (e) {
      setReplaceError(messageText(toUserMessage(e, 'replace it')));
    } finally {
      setReplacing(false);
    }
  }

  async function restore(version: number) {
    setAsking(null);
    setRestoring(version);
    setRestoreError(null);
    try {
      await restoreVersion(doc.id, version);
      toast.success(`Version ${version} is coming back.`, { description: REPLACE_NOTE });
      await refresh();
    } catch (e) {
      setRestoreError(messageText(toUserMessage(e, 'restore it')));
    } finally {
      setRestoring(null);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[min(40rem,calc(100vw-2rem))] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="break-words">{doc.name}</DialogTitle>
          <DialogDescription>
            {doc.byteSize > 0 ? `${formatBytes(doc.byteSize)} · ` : ''}Version {doc.version}
          </DialogDescription>
        </DialogHeader>

        {perms.update ? (
          <form onSubmit={(e) => void rename(e)} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Field label="Name" error={nameError} className="min-w-0 flex-1">
              <Input value={name} onChange={(e) => { setName(e.target.value); setNameError(null); }} maxLength={255} />
            </Field>
            <Button type="submit" variant="secondary" loading={renaming} disabled={name.trim() === doc.name}>
              Rename
            </Button>
          </form>
        ) : null}

        {perms.update ? (
          <form onSubmit={(e) => void replace(e)} noValidate className="grid gap-3 border-t border-border pt-4">
            <Field label="Replace the file" hint={REPLACE_NOTE} error={replaceError}>
              <FileInput
                key={fileKey}
                accept={ACCEPT_DOCUMENT}
                maxBytes={10 * 1024 * 1024}
                variant="dropzone"
                onFileChange={(f) => { setFile(f); setReplaceError(null); }}
                emptyLabel="Drop the new file here"
              />
            </Field>
            <div>
              <Button type="submit" loading={replacing} disabled={!file}>
                <Upload aria-hidden strokeWidth={1.5} />
                Replace
              </Button>
            </div>
          </form>
        ) : null}

        <section aria-labelledby={`history-${doc.id}`} className="grid gap-2 border-t border-border pt-4">
          <h3 id={`history-${doc.id}`} className="m-0 flex items-center gap-2 text-label font-semibold text-text">
            <History aria-hidden strokeWidth={1.5} className="size-4" />
            History
          </h3>
          {restoreError ? <Alert kind="error">{restoreError}</Alert> : null}
          {versions.isError ? (
            <Alert
              kind="error"
              title="Couldn’t load the history"
              action={<Button variant="secondary" size="sm" loading={versions.isFetching} onClick={() => void versions.refetch()}>Retry</Button>}
            >
              {toUserMessage(versions.error).detail}
            </Alert>
          ) : !versions.data ? (
            <div aria-busy="true"><Skeleton className="h-12 w-full" /><span className="sr-only">Loading the history</span></div>
          ) : (
            <ol role="list" className="m-0 list-none divide-y divide-border p-0">
              {versions.data.versions.map((v) => (
                <li key={v.version} className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                  <span className="min-w-0">
                    <span className="block font-medium text-text">
                      {changeWords(v)} <span className="font-normal text-text-3">· version {v.version}</span>
                    </span>
                    <span className="block text-meta tabular-nums text-text-3">
                      {formatWhen(v.createdAt)} · {formatBytes(v.byteSize)}
                    </span>
                  </span>
                  {v.live ? (
                    <StatusBadge tone="success">In use now</StatusBadge>
                  ) : perms.update ? (
                    <Button size="sm" variant="secondary" loading={restoring === v.version} disabled={restoring !== null} onClick={() => setAsking(v)}>
                      Restore
                      <span className="sr-only"> version {v.version}</span>
                    </Button>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </section>

        <ConfirmDialog
          open={asking !== null}
          onOpenChange={(o) => !o && setAsking(null)}
          tone="real-world"
          title={`Bring back version ${asking?.version ?? ''}?`}
          body={`Calls use it once it has been read again. The name goes back to “${asking?.name ?? ''}” too, and the version in use now stays in the history.`}
          confirmLabel="Bring it back"
          onConfirm={() => asking && void restore(asking.version)}
        />

        {perms.reindex || perms.delete ? (
          <DialogFooter className="border-t border-border pt-4">
            {perms.delete ? (
              <Button type="button" variant="secondary" onClick={onRemove}>
                <Trash2 aria-hidden strokeWidth={1.5} />
                Remove
              </Button>
            ) : null}
            {perms.reindex ? (
              <Button type="button" variant="secondary" loading={rereading} onClick={onReread}>
                <RotateCw aria-hidden strokeWidth={1.5} />
                Read again
              </Button>
            ) : null}
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
