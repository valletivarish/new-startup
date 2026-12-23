'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm';
import { ErrorState } from '@/components/ui/error-state';
import { SkeletonRows } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { formatWhen, INDIA_TIME } from '@/lib/format';
import { toUserMessage } from '@/lib/errors';
import { assistantKey } from './assistant-page';
import { listVersions, restoreVersion, sayOf, type VersionRow } from './assistants-api';
import { compareVersions } from './words';

const stateOf = (v: VersionRow): { tone: 'success' | 'info' | 'neutral'; word: string } =>
  v.status === 'published' ? { tone: 'success', word: 'Live' } : v.status === 'draft' ? { tone: 'info', word: 'Not live yet' } : { tone: 'neutral', word: 'Earlier' };

/** Every version, newest first: who saved and who published it, compare any two, restore an earlier one. */
export function VersionsCard({ id, canRestore, reloadKey }: { id: string; canRestore: boolean; reloadKey: string }) {
  const queryClient = useQueryClient();
  const versions = useQuery({ queryKey: ['assistant-versions', id, reloadKey], queryFn: () => listVersions(id) });
  const [picked, setPicked] = useState<string[]>([]);
  const [restoring, setRestoring] = useState<VersionRow | null>(null);
  const [error, setError] = useState<string | null>(null);

  const restore = useMutation({
    mutationFn: (v: VersionRow) => restoreVersion(id, v.id),
    onSuccess: (done) => {
      toast.success(`Version ${done.number} is live. It has the same settings as version ${done.restoredFrom}.`);
      setRestoring(null);
      setPicked([]);
      void queryClient.invalidateQueries({ queryKey: assistantKey(id) });
      void queryClient.invalidateQueries({ queryKey: ['assistants'] });
    },
    onError: (e) => setError(sayOf(e, 'go back to that version')),
  });

  if (versions.isError) {
    const m = toUserMessage(versions.error, 'load the versions');
    return <ErrorState title={m.title} cause={m.detail} onRetry={() => void versions.refetch()} retrying={versions.isFetching} />;
  }
  if (!versions.data) return <SkeletonRows rows={3} />;

  const list = versions.data.versions;
  const pair = list.filter((v) => picked.includes(v.id)).sort((x, y) => x.version - y.version);
  const changes = pair.length === 2 ? compareVersions(pair[0]!.configuration, pair[1]!.configuration) : null;
  const toggle = (vid: string) => setPicked((p) => (p.includes(vid) ? p.filter((x) => x !== vid) : p.length >= 2 ? [p[1]!, vid] : [...p, vid]));
  const live = list.find((v) => v.status === 'published');

  return (
    <div className="grid gap-4">
      <ul role="list" className="m-0 list-none divide-y divide-border rounded-card-sm border border-border p-0">
        {list.map((v) => {
          const s = stateOf(v);
          const who = [v.updatedByName ?? v.createdByName ? `Saved by ${v.updatedByName ?? v.createdByName}` : null, v.publishedByName ? `made live by ${v.publishedByName}` : null].filter(Boolean).join(', ');
          return (
            <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <Checkbox label={<span className="sr-only">Compare version {v.version}</span>} checked={picked.includes(v.id)} onChange={() => toggle(v.id)} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body font-medium text-text">Version {v.version}</span>
                  <StatusBadge tone={s.tone}>{s.word}</StatusBadge>
                  {v.restoredFromVersion ? <span className="text-meta text-text-3">Went back to version {v.restoredFromVersion}</span> : null}
                </div>
                <p className="m-0 mt-0.5 text-meta text-text-3">
                  {formatWhen(v.publishedAt ?? v.updatedAt, new Date(), INDIA_TIME)}
                  {who ? ` · ${who}` : ''}
                </p>
              </div>
              {canRestore && v.status === 'superseded' ? (
                <Button type="button" variant="secondary" size="sm" onClick={() => { setError(null); setRestoring(v); }}>
                  <RotateCcw aria-hidden strokeWidth={1.5} />
                  Go back to this one
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="m-0 text-meta text-text-3">Tick two versions to see what changed between them.</p>

      {changes ? (
        <section aria-label={`Changes between version ${pair[0]!.version} and version ${pair[1]!.version}`} className="grid gap-3 rounded-card-sm bg-subtle p-4">
          <h3 className="m-0 text-label font-semibold text-text">
            Version {pair[0]!.version} to version {pair[1]!.version}
          </h3>
          {changes.length ? (
            <dl className="m-0 grid gap-3">
              {changes.map((c) => (
                <div key={c.label} className="grid gap-1 sm:grid-cols-2 sm:gap-4">
                  <dt className="text-meta font-medium text-text-2 sm:col-span-2">{c.label}</dt>
                  <dd className="m-0 text-body text-text-2 [overflow-wrap:anywhere]">
                    <span className="block text-caption text-text-3">Version {pair[0]!.version}</span>
                    {c.before ?? 'Not there'}
                  </dd>
                  <dd className="m-0 text-body text-text [overflow-wrap:anywhere]">
                    <span className="block text-caption text-text-3">Version {pair[1]!.version}</span>
                    {c.after ?? 'Not there'}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="m-0 text-body text-text-2">These two have the same settings.</p>
          )}
        </section>
      ) : null}

      <ConfirmDialog
        open={restoring !== null}
        onOpenChange={(o) => !o && setRestoring(null)}
        tone="real-world"
        title={restoring ? `Go back to version ${restoring.version}?` : ''}
        body={
          <>
            This makes a new live version with the same settings as version {restoring?.version}. New calls use it at once.
            {live ? ` Version ${live.version} stays in the list, and you can go back to it again.` : ''}
          </>
        }
        confirmLabel="Go back to this one"
        busy={restore.isPending}
        error={error}
        onConfirm={() => restoring && restore.mutate(restoring)}
      />
    </div>
  );
}
