'use client';

/**
 * A button that asks for a file, waits while it is made, saves it, and says how many rows it has and until when it stays.
 * A request with `kind` goes through POST /exports (the server makes big files in the background); one with `href` is a
 * file the server gives at once. Hidden for people who may not export what was asked for.
 */

import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { call, ApiClientError } from '@/lib/api';
import { toUserMessage } from '@/lib/errors';
import { usePermissions } from '@/lib/use-me';
import { mayExport, readyText, type ExportRequest } from './downloads';

interface ExportView {
  id: string;
  status: 'preparing' | 'ready' | 'failed';
  rows: number | null;
  fileName: string;
  expiresAt: string;
}

type State = { phase: 'idle' } | { phase: 'preparing' } | { phase: 'ready'; view: ExportView | null } | { phase: 'error'; text: string };

const POLL_MS = 1500;
const GIVE_UP_MS = 10 * 60_000;

/** Saves what the server sent as a file. A refusal becomes the same kind of error every other screen shows. */
async function save(path: string, fallbackName: string): Promise<void> {
  const response = await fetch(path, { credentials: 'same-origin' }).catch(() => {
    throw new ApiClientError(0, { code: 'network', message: '' });
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { code?: string; message?: string };
    throw new ApiClientError(response.status, { code: body.code ?? 'http_error', message: body.message ?? '' });
  }
  const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await response.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function PrepareDownload({ request, label, disabled }: { request: ExportRequest; label: string; disabled?: boolean }) {
  const { can, ready } = usePermissions();
  const [state, setState] = useState<State>({ phase: 'idle' });
  const [transcripts, setTranscripts] = useState(false);
  const [recordings, setRecordings] = useState(false);
  const run = useRef(0);
  const key = JSON.stringify(request);

  // A new filter means a different file: forget the one that was ready.
  useEffect(() => {
    run.current += 1;
    setState({ phase: 'idle' });
  }, [key]);
  useEffect(() => () => void (run.current += 1), []);

  const direct = 'href' in request;
  if (!ready || (!direct && !mayExport(request.kind, can))) return null;
  const withCalls = !direct && request.kind !== 'contacts';
  const canTranscripts = withCalls && can('calls.read_transcript');
  const canRecordings = withCalls && can('calls.read_recording');
  const busy = state.phase === 'preparing';

  async function fetchFile(id: string, fallback: string) {
    await save(`/backend/exports/${id}/file`, fallback);
  }

  async function start() {
    const mine = (run.current += 1);
    const live = () => run.current === mine;
    setState({ phase: 'preparing' });
    try {
      if ('href' in request) {
        await save(request.href, request.fileName);
        if (live()) setState({ phase: 'ready', view: null });
        return;
      }
      let view = await call<ExportView>('/backend/exports', {
        method: 'POST',
        body: JSON.stringify({ ...request, ...(transcripts && canTranscripts ? { transcripts: true } : {}), ...(recordings && canRecordings ? { recordings: true } : {}) }),
      });
      for (const began = Date.now(); view.status === 'preparing' && live(); ) {
        if (Date.now() - began > GIVE_UP_MS) throw new Error('slow');
        await new Promise((r) => window.setTimeout(r, POLL_MS));
        if (!live()) return;
        view = await call<ExportView>(`/backend/exports/${view.id}`);
      }
      if (!live()) return;
      if (view.status === 'failed') throw new Error('failed');
      await fetchFile(view.id, view.fileName);
      if (live()) setState({ phase: 'ready', view });
    } catch (e) {
      if (!live()) return;
      const failed = e instanceof Error && !(e instanceof ApiClientError);
      setState({
        phase: 'error',
        text: failed ? 'We couldn’t prepare this file. Try again.' : toUserMessage(e, 'prepare this file').detail,
      });
    }
  }

  async function again(view: ExportView) {
    try {
      await fetchFile(view.id, view.fileName);
    } catch (e) {
      setState({ phase: 'error', text: toUserMessage(e, 'save this file').detail });
    }
  }

  return (
    <div className="grid justify-items-start gap-2">
      <Button variant="secondary" loading={busy} disabled={disabled || busy} onClick={() => void start()}>
        {busy ? null : <Download aria-hidden strokeWidth={1.5} />}
        {busy ? 'Preparing' : state.phase === 'error' ? 'Try again' : label}
      </Button>
      {withCalls && (canTranscripts || canRecordings) && state.phase !== 'preparing' ? (
        <details className="text-meta text-text-2">
          <summary className="w-fit cursor-pointer font-medium text-text">Add to the download</summary>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {canTranscripts ? <Checkbox label="What was said" checked={transcripts} onChange={(e) => setTranscripts(e.target.checked)} /> : null}
            {canRecordings ? <Checkbox label="Links to the recordings" checked={recordings} onChange={(e) => setRecordings(e.target.checked)} /> : null}
          </div>
        </details>
      ) : null}
      <p role={state.phase === 'error' ? 'alert' : 'status'} className="m-0 max-w-[40ch] text-meta text-text-2 empty:hidden">
        {state.phase === 'preparing'
          ? 'Preparing your file. It saves by itself when it is ready.'
          : state.phase === 'ready' && state.view
            ? readyText(state.view.rows, state.view.expiresAt)
            : state.phase === 'ready'
              ? 'Your file is saved. Look in your Downloads folder.'
              : state.phase === 'error'
              ? state.text
              : ''}
      </p>
      {state.phase === 'ready' && state.view ? (
        <Button variant="tertiary" size="sm" onClick={() => void again(state.view!)}>
          Save it again
        </Button>
      ) : null}
    </div>
  );
}
