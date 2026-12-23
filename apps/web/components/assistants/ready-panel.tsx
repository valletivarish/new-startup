'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Archive, ArrowRight, Copy, Pause, Play } from 'lucide-react';
import { RealCallsOff } from '@/components/calling/real-calls-off';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { Alert } from '@/components/ui/notice';
import type { PublishProblem } from './assistants-api';

/**
 * Beside the steps: what is still missing before it can be published (each problem with a button that jumps to
 * the field), then Save draft and Publish, and the things you can do with the assistant as a whole.
 */
export function ReadyPanel({
  state,
  line,
  problems,
  checking,
  realCallsOff,
  dirty,
  hasDraft,
  busy,
  can,
  onSave,
  onPublish,
  onJump,
  onPause,
  onCopy,
  onArchive,
}: {
  state: { status: string; hasUnpublishedChanges: boolean };
  /** The one next thing to do. */
  line: string;
  problems: PublishProblem[] | null;
  checking: boolean;
  /** Real phone calls are not switched on for this company yet. */
  realCallsOff: boolean;
  dirty: boolean;
  hasDraft: boolean;
  busy: 'save' | 'publish' | 'pause' | 'copy' | 'archive' | null;
  can: { update: boolean; deploy: boolean; pause: boolean; create: boolean; archive: boolean };
  onSave: () => void;
  onPublish: () => void;
  onJump: (p: PublishProblem) => void;
  onPause: () => void;
  onCopy: () => void;
  onArchive: () => Promise<void>;
}) {
  const [archiving, setArchiving] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const archived = state.status === 'archived';
  const nothingToPublish = !dirty && !hasDraft;
  return (
    <aside aria-labelledby="ready-title" className="rounded-card border border-border bg-canvas p-5 max-lg:order-first sm:p-6 lg:sticky lg:top-6">
      <h2 id="ready-title" className="m-0 text-title font-semibold text-text">
        Before it goes live
      </h2>
      <p className="mb-0 mt-1 text-body font-medium text-text" role="status">
        {line}
      </p>

      {problems && problems.length > 0 ? (
        <ul role="list" className="m-0 mt-4 grid list-none gap-3 p-0">
          {problems.map((p, i) => (
            <li key={`${p.code}-${p.field}-${i}`} className="grid gap-2 rounded-card-sm border border-border p-3">
              <span className="text-body text-text [overflow-wrap:anywhere]">{p.message}</span>
              {p.code === 'number_missing' && realCallsOff ? (
                <RealCallsOff className="text-meta" />
              ) : p.code === 'number_missing' ? (
                <Button asChild variant="secondary" size="sm" className="justify-self-start">
                  <Link href="/settings/calling">
                    Add the number
                    <ArrowRight aria-hidden strokeWidth={1.5} />
                  </Link>
                </Button>
              ) : p.field ? (
                <Button type="button" variant="secondary" size="sm" className="justify-self-start" onClick={() => onJump(p)}>
                  Go to it
                  <ArrowRight aria-hidden strokeWidth={1.5} />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : problems && hasDraft && !dirty ? (
        <p className="mb-0 mt-3 text-meta text-text-3">Nothing is missing.</p>
      ) : checking ? (
        <p className="mb-0 mt-3 text-meta text-text-3">Checking…</p>
      ) : null}

      {!archived && (can.update || can.deploy) ? (
        <div className="mt-5 flex flex-wrap gap-2 border-t border-border pt-5">
          {can.update ? (
            <Button type="button" variant={dirty ? 'primary' : 'secondary'} loading={busy === 'save'} disabled={!dirty || (busy !== null && busy !== 'save')} onClick={onSave}>
              Save
            </Button>
          ) : null}
          {can.deploy ? (
            <Button
              type="button"
              variant={dirty ? 'secondary' : 'primary'}
              loading={busy === 'publish'}
              disabled={nothingToPublish || (busy !== null && busy !== 'publish')}
              onClick={onPublish}
            >
              Make it live
            </Button>
          ) : null}
          {nothingToPublish ? <p className="m-0 basis-full text-meta text-text-3">Make it live is grey because there is nothing new to make live. Change something first.</p> : null}
          {!nothingToPublish && problems && problems.length > 0 ? <p className="m-0 basis-full text-meta text-text-3">{problems.length === 1 ? 'One thing' : `${problems.length} things`} above must be fixed first.</p> : null}
          {state.hasUnpublishedChanges && !dirty ? (
            <p className="m-0 basis-full text-meta text-text-3">Calls keep using the live version until you make your changes live.</p>
          ) : null}
        </div>
      ) : null}

      {!archived && (can.pause || can.create || can.archive) ? (
        <div className="mt-5 flex flex-wrap gap-2 border-t border-border pt-5">
          {can.pause && (state.status === 'published' || state.status === 'paused') ? (
            <Button type="button" variant="tertiary" size="sm" loading={busy === 'pause'} disabled={busy !== null && busy !== 'pause'} onClick={() => (state.status === 'paused' ? onPause() : setPausing(true))}>
              {state.status === 'paused' ? <Play aria-hidden strokeWidth={1.5} /> : <Pause aria-hidden strokeWidth={1.5} />}
              {state.status === 'paused' ? 'Switch back on' : 'Pause'}
            </Button>
          ) : null}
          {can.create ? (
            <Button type="button" variant="tertiary" size="sm" loading={busy === 'copy'} disabled={busy !== null && busy !== 'copy'} onClick={onCopy}>
              <Copy aria-hidden strokeWidth={1.5} />
              Make a copy
            </Button>
          ) : null}
          {can.archive ? (
            <Button type="button" variant="tertiary" size="sm" disabled={busy !== null} onClick={() => setArchiving(true)}>
              <Archive aria-hidden strokeWidth={1.5} />
              Archive
            </Button>
          ) : null}
        </div>
      ) : null}
      {state.status === 'paused' ? (
        <Alert kind="info" className="mt-4">
          Paused. Switch it back on when you want it to take calls again.
        </Alert>
      ) : null}

      <ConfirmDialog
        open={pausing}
        onOpenChange={setPausing}
        tone="real-world"
        title="Pause this assistant?"
        body="It stops answering and starting calls until you switch it back on."
        confirmLabel="Pause it"
        cancelLabel="Keep it on"
        busy={busy === 'pause'}
        onConfirm={() => {
          onPause();
          setPausing(false);
        }}
      />
      <ConfirmDialog
        open={archiving}
        onOpenChange={setArchiving}
        tone="danger"
        title="Archive this assistant?"
        body="It stops taking new calls and leaves every list. Its calls and results stay readable. This cannot be undone, but you can make a copy of it."
        confirmLabel="Archive"
        busy={busy === 'archive'}
        error={archiveError}
        onConfirm={() => {
          setArchiveError(null);
          void onArchive().then(
            () => setArchiving(false),
            (e: unknown) => setArchiveError(e instanceof Error ? e.message : 'It could not be archived. Try again.'),
          );
        }}
      />
    </aside>
  );
}
