'use client';

/**
 * "What it can answer from": the document sets this assistant may use, in order (the one higher up wins when two disagree),
 * a way to check it with a question, and what happens when the answer is not there. The list saves at once; the fallback
 * saves with the draft like the other steps.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, BookOpen, Plus, X } from 'lucide-react';
import { moveItem } from '@/components/connections/words';
import { AskDocuments } from '@/components/knowledge/ask-documents';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import { formatBytes } from '@/components/ui/input';
import {
  assistantSourcesKey,
  listAssistantSources,
  listDocumentSets,
  sayOf,
  setAssistantSources,
  type AssistantSource,
} from './assistants-api';
import { Controls, type StepProps } from './setup-steps';
import { SOURCE_STATE_LABEL, controlId, sourceLine } from './words';

const TONE = { ready: 'success', reading: 'info', failed: 'warning', empty: 'neutral' } as const;

export function KnowledgeStep({
  config: c,
  edit,
  canEdit,
  agentId,
  can,
  handoverAvailable,
  needsDocuments,
}: StepProps & { agentId: string; can: (p: string) => boolean; handoverAvailable: boolean; needsDocuments: boolean }) {
  const queryClient = useQueryClient();
  const key = assistantSourcesKey(agentId);
  const mine = useQuery({ queryKey: key, queryFn: () => listAssistantSources(agentId), enabled: can('agents.read') });
  const all = useQuery({ queryKey: ['document-sets'], queryFn: listDocumentSets, enabled: can('knowledge.read') && canEdit });
  const [pick, setPick] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (ids: string[]) => setAssistantSources(agentId, ids),
    onSuccess: (r) => {
      setProblem(null);
      queryClient.setQueryData(key, r);
      void queryClient.invalidateQueries({ queryKey: ['assistant-check', agentId] });
    },
    onError: (e) => setProblem(sayOf(e, 'save the list of documents')),
  });
  const list: AssistantSource[] = mine.data?.sources ?? [];
  const ids = list.map((s) => s.id);
  const free = (all.data?.sources ?? []).filter((s) => !ids.includes(s.id));
  const change = (next: string[]) => save.mutate(next);

  return (
    <div className="grid gap-5">
      {needsDocuments && mine.data && list.length === 0 ? (
        <Alert kind="warning">This kind of assistant answers from your documents. Add a group of documents below before you make it live.</Alert>
      ) : null}
      <div id={controlId('knowledge')} tabIndex={-1} className="grid gap-3 outline-none">
        <p className="m-0 text-text-2">
          The groups of documents it may read. When two disagree, the one higher up wins. Each change is saved as soon as you make it.
        </p>
        {mine.isError ? (
          <Alert kind="error">{sayOf(mine.error, 'load the documents')}</Alert>
        ) : !mine.data ? (
          <SkeletonRows rows={2} />
        ) : list.length === 0 ? (
          <p className="m-0 flex items-center gap-2 text-text-2">
            <BookOpen aria-hidden strokeWidth={1.5} className="size-4" />
            No documents yet. It answers only from what you wrote in the other parts.
          </p>
        ) : (
          <ol className="m-0 grid list-none gap-2 p-0" aria-label="Groups of documents, in order">
            {list.map((s, i) => {
              const line = sourceLine(s);
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-input border border-border px-3 py-2.5">
                  <span aria-hidden className="w-5 text-meta tabular-nums text-text-3">{i + 1}</span>
                  <div className="min-w-[12rem] flex-1">
                    <p className="m-0 text-body font-medium text-text [overflow-wrap:anywhere]">{s.name}</p>
                    <p className="m-0 text-meta text-text-3">{line.text}</p>
                  </div>
                  <StatusBadge tone={TONE[line.state]}>{SOURCE_STATE_LABEL[line.state]}</StatusBadge>
                  {canEdit ? (
                    <div className="flex items-center gap-1">
                      <IconButton size="sm" variant="quiet" label={`Move ${s.name} up`} disabled={i === 0 || save.isPending} onClick={() => change(moveItem(ids, i, -1))}>
                        <ArrowUp aria-hidden strokeWidth={1.5} />
                      </IconButton>
                      <IconButton size="sm" variant="quiet" label={`Move ${s.name} down`} disabled={i === list.length - 1 || save.isPending} onClick={() => change(moveItem(ids, i, 1))}>
                        <ArrowDown aria-hidden strokeWidth={1.5} />
                      </IconButton>
                      <IconButton size="sm" variant="quiet" label={`Remove ${s.name}`} disabled={save.isPending} onClick={() => change(ids.filter((x) => x !== s.id))}>
                        <X aria-hidden strokeWidth={1.5} />
                      </IconButton>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
        {canEdit && can('knowledge.read') ? (
          <div className={`flex flex-wrap gap-3 ${free.length ? 'items-end' : 'items-center'}`}>
            {free.length ? (
              <>
                <Field label="Add a group of documents" className="min-w-0 flex-1 sm:max-w-xs">
                  <Select value={pick} onChange={(e) => setPick(e.target.value)}>
                    <option value="">Choose one</option>
                    {free.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!pick || ids.length >= 20}
                  loading={save.isPending}
                  onClick={() => {
                    change([...ids, pick]);
                    setPick('');
                  }}
                >
                  <Plus aria-hidden strokeWidth={1.5} />
                  Add
                </Button>
              </>
            ) : (
              <p className="m-0 text-meta text-text-3">{all.data ? (list.length ? 'Every group of documents is already in the list.' : 'You have no groups of documents yet.') : ''}</p>
            )}
            {can('knowledge.read') ? (
              <Button asChild variant="tertiary">
                <Link href="/settings/documents">Add documents</Link>
              </Button>
            ) : null}
          </div>
        ) : null}
        {problem ? <Alert kind="error">{problem}</Alert> : null}
        {list.length ? <p className="m-0 text-meta text-text-3">Together: {formatBytes(list.reduce((n, s) => n + s.totalBytes, 0))}.</p> : null}
      </div>

      {can('knowledge.read') && list.length ? <AskDocuments agentId={agentId} /> : null}

      <div className="border-t border-border pt-5">
        <Controls canEdit={canEdit}>
          <Field label="When the answer is not there" hint="What happens is saved with the call, with the question that was asked." className="max-w-sm">
            <Select
              id={controlId('fallback')}
              value={c.fallback}
              onChange={(e) => edit((x) => ({ ...x, fallback: e.target.value as typeof c.fallback, handover: e.target.value === 'pass_to_person' ? (x.handover ?? { number: '', mode: 'introduced' }) : x.handover }))}
            >
              <option value="take_message">Take a message</option>
              <option value="offer_callback">Offer a callback</option>
              {handoverAvailable || c.fallback === 'pass_to_person' ? <option value="pass_to_person">Pass to a person</option> : null}
            </Select>
          </Field>
          {c.fallback === 'pass_to_person' ? (
            <div className="grid max-w-xl gap-4 sm:grid-cols-2">
              <Field label="Number of the person" hint="A 10-digit Indian mobile number, or one that starts with +91.">
                <Input
                  id={controlId('handover.number')}
                  type="tel"
                  inputMode="tel"
                  value={c.handover?.number ?? ''}
                  onChange={(e) => edit((x) => ({ ...x, handover: { mode: x.handover?.mode ?? 'introduced', number: e.target.value } }))}
                />
              </Field>
              <Field label="How it passes the call">
                <Select value={c.handover?.mode ?? 'introduced'} onChange={(e) => edit((x) => ({ ...x, handover: { number: x.handover?.number ?? '', mode: e.target.value as 'straight' | 'introduced' } }))}>
                  <option value="introduced">Tell them who is calling first</option>
                  <option value="straight">Put the call straight through</option>
                </Select>
              </Field>
            </div>
          ) : null}
        </Controls>
      </div>
    </div>
  );
}
