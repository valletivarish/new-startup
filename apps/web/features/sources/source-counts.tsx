'use client';

import { useQuery } from '@tanstack/react-query';
import { ShareBars } from '@/components/analytics/charts';
import { getSourceCounts, type SourceCount } from '@/lib/api';
import { formatWhen } from '@/lib/format';
import { sourceTag } from './registry';

/** Counts per source, biggest first, each under the words the rows use. */
export function sourceRows(counts: readonly SourceCount[]) {
  return counts.map((c) => ({ key: c.source, label: sourceTag(c.source), count: c.count, lastAt: c.lastAt }));
}

/** "Typed in 3 · CSV 12 · last added 22 Oct, 14:05" */
export function sourceLine(counts: readonly SourceCount[]): string {
  if (counts.length === 0) return '';
  const last = counts.map((c) => c.lastAt).sort().at(-1);
  const when = formatWhen(last);
  return [...sourceRows(counts).map((r) => `${r.label} ${r.count}`), when ? `last added ${when}` : '']
    .filter(Boolean)
    .join(' · ');
}

function useSourceCounts(jobId: string | undefined, enabled: boolean) {
  return useQuery({ queryKey: ['source-counts', jobId ?? 'all'], queryFn: () => getSourceCounts(jobId), enabled });
}

/** One line for a job's People tab. Renders nothing until there is someone to count. */
export function WhereTheyCameFrom({ jobId, enabled = true }: { jobId: string; enabled?: boolean }) {
  const { data } = useSourceCounts(jobId, enabled);
  const line = data ? sourceLine(data.sources) : '';
  if (!line) return null;
  return (
    <p className="m-0 text-meta text-text-3">
      <span className="font-medium text-text-2">Where they came from:</span> {line}
    </p>
  );
}

/** The workspace-wide table on Reports. */
export function SourceCountsBars({ jobId, enabled = true }: { jobId?: string; enabled?: boolean }) {
  const { data } = useSourceCounts(jobId, enabled);
  if (!data) return null;
  const rows = sourceRows(data.sources);
  const total = rows.reduce((n, r) => n + r.count, 0);
  if (total === 0) return null;
  return (
    <section aria-labelledby="analytics-sources" className="rounded-card border border-border bg-canvas p-5 sm:p-6">
      <h2 id="analytics-sources" className="m-0 text-title font-semibold text-text">
        Where candidates come from
      </h2>
      <p className="mb-5 mt-1 text-meta text-text-3">
        Each person is counted once, under the way they first came in.
      </p>
      <ShareBars
        label="Where candidates come from"
        total={total}
        rows={rows.map((r) => ({
          key: r.key,
          label: (
            <span>
              {r.label}
              <span className="block text-caption text-text-3">last added {formatWhen(r.lastAt)}</span>
            </span>
          ),
          count: r.count,
        }))}
      />
    </section>
  );
}
