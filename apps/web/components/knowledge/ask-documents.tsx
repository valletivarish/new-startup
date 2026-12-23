'use client';

/**
 * "Ask your documents" (I9): type a question, see the three passages a call would use, with the
 * document, the page and how well each matches. Used on Settings, Company documents (all documents)
 * and in an assistant's Information step (agentId: only its list, in its order).
 */

import { useId, useState, type FormEvent } from 'react';
import { BookText, MessageSquareQuote, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/state-tag';
import { messageText, toUserMessage } from '@/lib/errors';
import { usePermissions } from '@/lib/use-me';
import { askDocuments, type Passage } from './api';
import { NOTHING_FOUND, matchWords, pageWords } from './words';

type Answer = { question: string; passages: Passage[]; message: string | null };

export function AskDocuments({ agentId, sourceId }: { agentId?: string; sourceId?: string }) {
  const { can, ready } = usePermissions();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingId = useId();
  if (!ready || !can('knowledge.read')) return null;

  async function ask(event: FormEvent) {
    event.preventDefault();
    const asked = question.trim();
    if (!asked) {
      setError('Type a question first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const out = await askDocuments({ question: asked, ...(agentId ? { agentId } : {}), ...(sourceId ? { sourceId } : {}) });
      setAnswer({ question: asked, passages: out.passages, message: out.message });
    } catch (e) {
      // The question stays in the box; the old answer stays on screen until a new one arrives.
      setError(messageText(toUserMessage(e, 'look that up')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={headingId} className="rounded-card border border-border bg-canvas p-5 sm:p-6">
      <h2 id={headingId} className="m-0 text-title font-semibold text-text">
        Test it: ask a question
      </h2>
      <p className="mb-0 mt-1 text-text-2">
        Type a question a caller might ask. You see the three pieces of text HRVoice would find, and how well each fits.
      </p>
      <form onSubmit={(e) => void ask(e)} noValidate className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
        <Field label="Question" error={error} className="min-w-0 flex-1">
          <Input
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value);
              setError(null);
            }}
            maxLength={300}
            autoComplete="off"
            placeholder="For example, what does rice cost?"
          />
        </Field>
        <Button type="submit" loading={busy} className="sm:mb-px">
          <Search aria-hidden strokeWidth={1.5} />
          Ask
        </Button>
      </form>
      <div aria-live="polite" className="mt-4 space-y-3">
        {answer && answer.passages.length === 0 ? (
          <p className="m-0 text-text-2">{answer.message ?? NOTHING_FOUND}</p>
        ) : null}
        {answer && answer.passages.length > 0 ? (
          <>
            <p className="m-0 text-meta text-text-3">Best matches for “{answer.question}”</p>
            <ol role="list" className="m-0 grid list-none gap-3 p-0">
              {answer.passages.map((p, i) => (
                <li key={`${p.documentId}-${i}`} className="rounded-card-sm border border-border bg-subtle p-4">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="min-w-0 break-words font-medium text-text">{p.document}</span>
                    {pageWords(p.page) ? <span className="text-meta text-text-3">{pageWords(p.page)}</span> : null}
                    {p.kind === 'qa' ? (
                      <StatusBadge tone="info" icon={MessageSquareQuote}>
                        Saved answer
                      </StatusBadge>
                    ) : (
                      <StatusBadge tone="neutral" icon={BookText}>
                        Document
                      </StatusBadge>
                    )}
                    <span className="text-meta tabular-nums text-text-2 sm:ml-auto">{matchWords(p.score)}</span>
                  </div>
                  <p className="mb-0 mt-2 whitespace-pre-line break-words text-text-2">{p.text}</p>
                </li>
              ))}
            </ol>
          </>
        ) : null}
      </div>
    </section>
  );
}
