'use client';

/** One line per assistant for the period, and for one assistant two of its versions side by side. */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LoadError } from '@/components/shared/load-error';
import { listVersions } from '@/components/assistants/assistants-api';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Select } from '@/components/ui/input';
import { SkeletonRows } from '@/components/ui/skeleton';
import { ListCell, ListRow, ListRowPrimary, ListRows } from '@/components/ui/strip';
import { CARD, CardTitle } from './call-numbers';
import { getAssistantReport, getVersionsReport, reportsKey, type AssistantReportLine, type ReportFilter } from './reports-api';
import { compareRows, countText, lengthText, percentText, withShare } from './report-words';

const HEADS = ['Calls', 'Picked up', 'Talked to the end', 'Average length'];

export function AssistantTable({ filter }: { filter: ReportFilter }) {
  const lines = useQuery({ queryKey: [...reportsKey, 'assistants', filter], queryFn: () => getAssistantReport(filter), staleTime: 15_000 });
  const [comparing, setComparing] = useState<AssistantReportLine['assistant'] | null>(null);

  if (lines.isError) return <LoadError error={lines.error} context="load the assistants" onRetry={() => void lines.refetch()} retrying={lines.isFetching} />;
  if (!lines.data) return <SkeletonRows rows={3} />;
  const items = lines.data.items;
  if (items.length === 0) return null;
  const goal = items.some((i) => i.goal);

  return (
    <>
      <section aria-labelledby="by-assistant">
        <h2 id="by-assistant" className="m-0 mb-3 text-section text-text">
          By assistant
        </h2>
        <ListRows
          aria-label="By assistant"
          columns={`minmax(0,1fr) repeat(${HEADS.length + (goal ? 1 : 0)}, minmax(5.5rem, auto)) auto`}
          header={
            <>
              <span>Assistant</span>
              {[...HEADS, ...(goal ? ['Goal'] : [])].map((h) => (
                <span key={h} className="text-right">
                  {h}
                </span>
              ))}
              <span className="sr-only">Versions</span>
            </>
          }
        >
          {items.map((l) => (
            <ListRow key={l.assistant.id}>
              <ListRowPrimary title={l.assistant.name} meta={l.assistant.status === 'archived' ? 'Archived' : undefined} />
              {[
                l.calls,
                withShare(l.answered, l.answerRate),
                withShare(l.completed, l.completionRate),
                lengthText(l.averageSeconds),
                ...(goal ? [l.goal ? percentText(l.goal.rate) : '–'] : []),
              ].map((v, i) => (
                <ListCell key={i} className="text-right tabular-nums text-text max-md:hidden">
                  {v}
                </ListCell>
              ))}
              <ListCell className="md:hidden">
                {l.calls === 0 ? 'No calls' : [countText(l.calls, 'call', 'calls'), `${percentText(l.answerRate)} answered`, `${percentText(l.completionRate)} completed`].join(' · ')}
              </ListCell>
              <ListCell>
                <Button variant="tertiary" size="sm" aria-pressed={comparing?.id === l.assistant.id} onClick={() => setComparing(comparing?.id === l.assistant.id ? null : l.assistant)}>
                  Compare earlier versions
                  <span className="sr-only"> of {l.assistant.name}</span>
                </Button>
              </ListCell>
            </ListRow>
          ))}
        </ListRows>
      </section>
      {comparing ? <Versions assistant={comparing} filter={filter} onClose={() => setComparing(null)} /> : null}
    </>
  );
}

function Versions({ assistant, filter, onClose }: { assistant: { id: string; name: string }; filter: ReportFilter; onClose: () => void }) {
  const versions = useQuery({ queryKey: [...reportsKey, 'versions-list', assistant.id], queryFn: () => listVersions(assistant.id) });
  const [picked, setPicked] = useState<{ a?: number; b?: number }>({});
  const list = versions.data?.versions ?? [];
  const numbers = [...new Set(list.map((v) => v.version))].sort((x, y) => y - x);
  const b = picked.b ?? numbers[0];
  const a = picked.a ?? numbers[1];
  const report = useQuery({
    queryKey: [...reportsKey, 'versions', assistant.id, a, b, filter],
    queryFn: () => getVersionsReport(assistant.id, a!, b!, filter),
    enabled: a !== undefined && b !== undefined && a !== b,
    staleTime: 15_000,
  });
  const word = (n: number) => {
    const s = list.find((v) => v.version === n)?.status;
    return `Version ${n}${s === 'published' ? ' (live)' : s === 'draft' ? ' (not live yet)' : ''}`;
  };
  const options = (
    <>
      {numbers.map((n) => (
        <option key={n} value={n}>
          {word(n)}
        </option>
      ))}
    </>
  );

  return (
    <section aria-labelledby="versions-h" className={CARD}>
      <CardTitle id="versions-h" title={`Compare two earlier versions of ${assistant.name}`}>
        The same period and filter, for calls made with each version.
      </CardTitle>
      {versions.isError ? (
        <LoadError error={versions.error} context="load the versions" onRetry={() => void versions.refetch()} retrying={versions.isFetching} />
      ) : !versions.data ? (
        <SkeletonRows rows={3} />
      ) : numbers.length < 2 ? (
        <EmptyState headingLevel={3} title="Only one version so far" description="Make a change live to compare it with this one." className="py-6" />
      ) : (
        <div className="grid gap-5">
          <div className="grid grid-cols-2 gap-3 sm:flex">
            <label className="grid gap-1 text-meta text-text-3">
              First version
              <Select value={a} onChange={(e) => setPicked({ a: Number(e.target.value), b })} className="sm:w-48">
                {options}
              </Select>
            </label>
            <label className="grid gap-1 text-meta text-text-3">
              Second version
              <Select value={b} onChange={(e) => setPicked({ a, b: Number(e.target.value) })} className="sm:w-48">
                {options}
              </Select>
            </label>
          </div>
          {a === b ? (
            <p className="m-0 text-text-2">Choose two different versions.</p>
          ) : report.isError ? (
            <LoadError error={report.error} context="compare these versions" onRetry={() => void report.refetch()} retrying={report.isFetching} />
          ) : !report.data ? (
            <SkeletonRows rows={4} />
          ) : (
            <>
              <table className="w-full border-collapse text-body">
                <caption className="sr-only">{`${word(a!)} and ${word(b!)}`}</caption>
                <thead>
                  <tr className="border-b border-border text-left text-caption font-medium text-text-3">
                    <th scope="col" className="py-2 pr-3 font-medium">Measure</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{word(a!)}</th>
                    <th scope="col" className="py-2 pl-3 text-right font-medium">{word(b!)}</th>
                  </tr>
                </thead>
                <tbody>
                  {compareRows(report.data.a, report.data.b).map((r) => (
                    <tr key={r.label} className="border-b border-border last:border-0">
                      <th scope="row" className="py-2.5 pr-3 text-left font-normal text-text-2">{r.label}</th>
                      <td className="px-3 py-2.5 text-right tabular-nums text-text">{r.a}</td>
                      <td className="py-2.5 pl-3 text-right tabular-nums text-text">{r.b}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="m-0 text-meta text-text-3">All versions of {assistant.name} together: {countText(report.data.total.calls, 'call', 'calls')}.</p>
            </>
          )}
          <div>
            <Button variant="tertiary" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
