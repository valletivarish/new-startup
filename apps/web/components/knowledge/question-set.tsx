'use client';

/** A set of questions and answers: add, edit, delete, search when it is long. Up to 500 a set. */

import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquareQuote, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm';
import { IconButton } from '@/components/ui/icon-button';
import { Field, Input, SearchInput, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { messageText, toUserMessage } from '@/lib/errors';
import type { KnowledgeSource } from '@/lib/api';
import { addQuestion, editQuestion, listQuestions, removeQuestion, type QuestionRow } from './api';
import { MAX_QUESTIONS, QUESTIONS_SEARCH_FROM, questionCountWords } from './words';

export function QuestionSet({
  source,
  canCreate,
  canUpdate,
  canDelete,
  onRemoveSet,
}: {
  source: KnowledgeSource;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  onRemoveSet: () => void;
}) {
  const queryClient = useQueryClient();
  const key = ['knowledge', 'questions', source.id];
  const list = useQuery({ queryKey: key, queryFn: () => listQuestions(source.id) });
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [adding, setAdding] = useState(false);
  const [errors, setErrors] = useState<{ question?: string; answer?: string; form?: string }>({});
  const [editing, setEditing] = useState<QuestionRow | null>(null);
  const [draft, setDraft] = useState({ question: '', answer: '' });
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<QuestionRow | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [find, setFind] = useState('');
  // A change shows here at once, but calls use the set only after it is read again.
  const [changed, setChanged] = useState(false);
  const rows = list.data?.questions ?? [];
  const shown = find.trim() ? rows.filter((r) => `${r.question} ${r.answer}`.toLowerCase().includes(find.trim().toLowerCase())) : rows;
  const full = rows.length >= MAX_QUESTIONS;
  const reload = () => queryClient.invalidateQueries({ queryKey: key });

  /** The server's plain message for a field, else one for the form. */
  const fieldMessages = (e: unknown, doing: string) => {
    const m = toUserMessage(e, doing);
    const pick = (f: string) => m.fieldErrors?.find((x) => x.field === f)?.message;
    return { question: pick('question'), answer: pick('answer'), form: pick('question') || pick('answer') ? undefined : messageText(m) };
  };

  async function add(event: FormEvent) {
    event.preventDefault();
    const q = question.trim();
    const a = answer.trim();
    const next = { question: q ? undefined : 'Type the question.', answer: a ? undefined : 'Type the answer.' };
    setErrors(next);
    if (next.question || next.answer) return;
    setAdding(true);
    try {
      await addQuestion(source.id, { question: q, answer: a });
      setQuestion('');
      setAnswer('');
      setChanged(true);
      await reload();
    } catch (e) {
      setErrors(fieldMessages(e, 'add it')); // what was typed stays
    } finally {
      setAdding(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    setSaving(true);
    setEditError(null);
    try {
      await editQuestion(editing.id, { question: draft.question.trim(), answer: draft.answer.trim() });
      setEditing(null);
      setChanged(true);
      await reload();
    } catch (e) {
      const f = fieldMessages(e, 'save it');
      setEditError(f.question ?? f.answer ?? f.form ?? null);
    } finally {
      setSaving(false);
    }
  }

  async function confirmRemove() {
    if (!removing) return;
    setRemoveBusy(true);
    setRemoveError(null);
    try {
      await removeQuestion(removing.id);
      setRemoving(null);
      toast.success('Question removed.');
      setChanged(true);
      await reload();
    } catch (e) {
      setRemoveError(messageText(toUserMessage(e, 'remove it')));
    } finally {
      setRemoveBusy(false);
    }
  }

  return (
    <section aria-labelledby={`qa-${source.id}`} className="rounded-card border border-border bg-canvas p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`qa-${source.id}`} className="m-0 flex items-center gap-2 text-title font-semibold text-text">
            <MessageSquareQuote aria-hidden strokeWidth={1.5} className="size-5 shrink-0 text-text-3" />
            <span className="break-words">{source.name}</span>
          </h3>
          <p className="mb-0 mt-1 text-meta tabular-nums text-text-3">{list.data ? questionCountWords(rows.length) : ' '}</p>
        </div>
        {canDelete ? (
          <Button variant="quiet" size="sm" onClick={onRemoveSet}>
            <Trash2 aria-hidden strokeWidth={1.5} />
            Remove this set
          </Button>
        ) : null}
      </div>

      {changed ? (
        <p role="status" className="mb-0 mt-3 text-meta text-text-3">
          Saved. Calls and the test above use this change after the set has been read again, which can take a few minutes.
        </p>
      ) : null}

      {canCreate ? (
        full ? (
          <p className="mb-0 mt-4 text-text-2">This set has {MAX_QUESTIONS} questions, the most one set can hold.</p>
        ) : (
          <form onSubmit={(e) => void add(e)} noValidate className="mt-4 grid gap-3">
            <Field label="Question" error={errors.question}>
              <Input value={question} onChange={(e) => { setQuestion(e.target.value); setErrors({}); }} maxLength={300} placeholder="For example, Do you deliver on Sundays?" />
            </Field>
            <Field label="Answer" error={errors.answer}>
              <Textarea value={answer} onChange={(e) => { setAnswer(e.target.value); setErrors({}); }} maxLength={2000} rows={3} placeholder="What HRVoice should say" />
            </Field>
            {errors.form ? <Alert kind="error">{errors.form}</Alert> : null}
            <div>
              <Button type="submit" variant="secondary" loading={adding}>
                <Plus aria-hidden strokeWidth={1.5} />
                Add question
              </Button>
            </div>
          </form>
        )
      ) : null}

      <div className="mt-5">
        {list.isError ? (
          <Alert kind="error" title="Couldn’t load the questions" action={<Button variant="secondary" size="sm" loading={list.isFetching} onClick={() => void list.refetch()}>Retry</Button>}>
            {toUserMessage(list.error).detail}
          </Alert>
        ) : !list.data ? (
          <div aria-busy="true"><Skeleton className="h-14 w-full" /><span className="sr-only">Loading the questions</span></div>
        ) : rows.length === 0 ? (
          <p className="m-0 text-text-2">No questions yet. Add the first one above.</p>
        ) : (
          <>
            {rows.length >= QUESTIONS_SEARCH_FROM ? (
              <SearchInput aria-label={`Search the questions in ${source.name}`} value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search the questions" className="mb-3" />
            ) : null}
            {shown.length === 0 ? <p className="m-0 text-text-2">No question matches that.</p> : null}
            <ul role="list" className="m-0 list-none divide-y divide-border p-0">
              {shown.map((r) =>
                editing?.id === r.id ? (
                  <li key={r.id} className="py-3">
                    <form onSubmit={(e) => void save(e)} noValidate className="grid gap-3">
                      <Field label="Question">
                        <Input value={draft.question} onChange={(e) => setDraft({ ...draft, question: e.target.value })} maxLength={300} />
                      </Field>
                      <Field label="Answer" error={editError}>
                        <Textarea value={draft.answer} onChange={(e) => setDraft({ ...draft, answer: e.target.value })} maxLength={2000} rows={3} />
                      </Field>
                      <div className="flex gap-2">
                        <Button type="submit" size="sm" loading={saving}>Save</Button>
                        <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={() => setEditing(null)}>Cancel</Button>
                      </div>
                    </form>
                  </li>
                ) : (
                  <li key={r.id} className="flex items-start justify-between gap-3 py-3">
                    <span className="min-w-0">
                      <span className="block break-words font-medium text-text">{r.question}</span>
                      <span className="block whitespace-pre-line break-words text-text-2">{r.answer}</span>
                    </span>
                    <span className="flex shrink-0 gap-1">
                      {canUpdate ? (
                        <IconButton size="sm" variant="quiet" label={editing ? `Edit “${r.question}” (save or cancel the one you are editing first)` : `Edit “${r.question}”`} disabled={editing !== null} onClick={() => { setEditing(r); setDraft({ question: r.question, answer: r.answer }); setEditError(null); }}>
                          <Pencil aria-hidden strokeWidth={1.5} />
                        </IconButton>
                      ) : null}
                      {canDelete ? (
                        <IconButton size="sm" variant="quiet" label={`Remove “${r.question}”`} onClick={() => { setRemoveError(null); setRemoving(r); }}>
                          <Trash2 aria-hidden strokeWidth={1.5} />
                        </IconButton>
                      ) : null}
                    </span>
                  </li>
                ),
              )}
            </ul>
          </>
        )}
      </div>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remove this question?"
        body="HRVoice stops using this answer on calls."
        confirmLabel="Remove"
        tone="danger"
        busy={removeBusy}
        error={removeError}
        onConfirm={() => void confirmRemove()}
      />
    </section>
  );
}
