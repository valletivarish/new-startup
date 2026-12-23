'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, BookOpen, CalendarCheck, CalendarClock, ClipboardList, FilePlus, MessageSquareText, PackageCheck, PhoneIncoming, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/components/ui/cn';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { IconTile } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Field, Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { toUserMessage } from '@/lib/errors';
import { createAssistant, listStartingPoints, sayOf, type StartingPoint, type StartingPoints } from './assistants-api';
import { DIRECTION_LABEL } from './words';

const ICON: Record<string, LucideIcon> = {
  reception: PhoneIncoming,
  appointment_reminder: CalendarClock,
  order_confirmation: PackageCheck,
  survey: ClipboardList,
  feedback: MessageSquareText,
  blank: FilePlus,
  support: BookOpen,
  appointment_booking: CalendarCheck,
};

export const startingPointsKey = ['assistants', 'starting-points'] as const;
export const useStartingPoints = (enabled = true) =>
  useQuery({ queryKey: startingPointsKey, queryFn: listStartingPoints, enabled, staleTime: 5 * 60_000 });

/** The four most used starting points come first; the rest are under "More kinds of call". */
const MOST_USED = ['reception', 'appointment_reminder', 'order_confirmation', 'customer_qualification'];

function PointCard({ p, onPick }: { p: StartingPoint; onPick: (p: StartingPoint) => void }) {
  const Icon = ICON[p.key] ?? Bot;
  return (
    <li className="flex">
      <button type="button" onClick={() => onPick(p)} className={CARD}>
        <IconTile>
          <Icon />
        </IconTile>
        <span className="min-w-0">
          <span className="block text-body font-semibold text-text">{p.name}</span>
          <span className="mt-0.5 block text-meta text-text-2">{p.summary}</span>
          <span className="mt-1.5 block text-caption text-text-3">
            {DIRECTION_LABEL[p.direction]}
            {p.callable ? '' : '. For now you can only practise it'}
            {p.needs?.length ? `. First ${p.needs.map((n) => (n === 'documents' ? 'add a file about your business' : 'connect your calendar')).join(' and ')}` : ''}
          </span>
        </span>
      </button>
    </li>
  );
}

/** One card per starting point, and one line that sends hiring to the Jobs page. */
export function StartingPointCards({ points, onPick, hiring }: { points: StartingPoint[]; onPick: (p: StartingPoint) => void; hiring: boolean }) {
  const first = MOST_USED.flatMap((k) => points.filter((p) => p.key === k));
  const more = points.filter((p) => !MOST_USED.includes(p.key));
  const grid = 'm-0 grid list-none gap-3 p-0 sm:grid-cols-2';
  return (
    <div className="grid gap-4">
      <ul role="list" className={grid}>
        {first.map((p) => (
          <PointCard key={p.key} p={p} onPick={onPick} />
        ))}
      </ul>
      {more.length ? (
        <details>
          <summary className="w-fit cursor-pointer text-label font-medium text-text">More kinds of call</summary>
          <ul role="list" className={`${grid} mt-3`}>
            {more.map((p) => (
              <PointCard key={p.key} p={p} onPick={onPick} />
            ))}
          </ul>
        </details>
      ) : null}
      {hiring ? (
        <p className="m-0 text-meta text-text-2">
          To phone people who applied for a job, <Link href="/jobs?create=1" className="font-medium text-text underline underline-offset-4">make a job on the Jobs page</Link>.
        </p>
      ) : null}
    </div>
  );
}

const CARD =
  'flex w-full items-start gap-3 rounded-card border border-border bg-canvas p-4 text-left no-underline transition-colors duration-fast hover:border-text-3 hover:bg-subtle focus-visible:outline-offset-2';

/** Pick a starting point, then name it and answer the one question. Creating opens its Set up page. */
export function NewAssistantDialog({
  open,
  onOpenChange,
  initial,
  canCreateJobs,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Open on the name step of this starting point (from the empty page's cards). */
  initial: StartingPoint | null;
  canCreateJobs: boolean;
}) {
  const points = useStartingPoints(open);
  const [picked, setPicked] = useState<StartingPoint | null>(null);
  const chosen = picked ?? initial;
  const close = (next: boolean) => {
    if (!next) setPicked(null);
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className={chosen ? undefined : 'sm:max-w-2xl'}>
        {chosen && points.data ? (
          <NameStep key={chosen.key} point={chosen} voice={points.data.defaultVoice} onBack={picked || !initial ? () => setPicked(null) : undefined} onDone={() => close(false)} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>What should the assistant do?</DialogTitle>
              <DialogDescription>Pick one to begin. You can change everything after.</DialogDescription>
            </DialogHeader>
            {points.isError ? (
              <ErrorState
                title={toUserMessage(points.error, 'load the starting points').title}
                cause={toUserMessage(points.error, 'load the starting points').detail}
                onRetry={() => void points.refetch()}
                retrying={points.isFetching}
              />
            ) : points.data ? (
              <StartingPointCards points={points.data.startingPoints} onPick={setPicked} hiring={canCreateJobs} />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2" aria-busy>
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-24 w-full" />
                ))}
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function NameStep({ point, voice, onBack, onDone }: { point: StartingPoint; voice: StartingPoints['defaultVoice']; onBack?: () => void; onDone: () => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [affects, setAffects] = useState(point.affectsAPerson);
  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setNameError('Give the assistant a name.');
    if (trimmed.length > 80) return setNameError('A name can be up to 80 characters.');
    setBusy(true);
    setNameError(null);
    setFormError(null);
    try {
      const created = await createAssistant({ name: trimmed, startingPoint: point.key, affectsAPerson: affects });
      void queryClient.invalidateQueries({ queryKey: ['assistants'] });
      onDone();
      router.push(`/assistants/${created.id}/setup`);
    } catch (e) {
      setFormError(sayOf(e, 'create the assistant'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{point.name}</DialogTitle>
        <DialogDescription>{point.summary}</DialogDescription>
      </DialogHeader>
      <form onSubmit={create} noValidate className="grid gap-5">
        <Field label="Name" error={nameError} hint="The name it gives when it introduces itself on a call.">
          <Input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (nameError) setNameError(null);
            }}
            placeholder="For example, Maya"
            maxLength={80}
            autoComplete="off"
            autoFocus
          />
        </Field>
        <fieldset className="m-0 grid gap-2 border-0 p-0">
          <legend className="mb-1 text-label font-medium text-text">Will this call decide if someone gets a job, a loan, medical care or a house?</legend>
          <div className="flex gap-2">
            {[
              { value: true, label: 'Yes' },
              { value: false, label: 'No' },
            ].map((o) => (
              <label
                key={o.label}
                className={cn(
                  'flex min-h-10 flex-1 cursor-pointer items-center gap-2 rounded-input border px-3 text-body',
                  affects === o.value ? 'border-accent shadow-[inset_0_0_0_1px_var(--accent)]' : 'border-border hover:border-text-3',
                )}
              >
                <input type="radio" name="affects" checked={affects === o.value} onChange={() => setAffects(o.value)} className="accent-[var(--accent)]" />
                {o.label}
              </label>
            ))}
          </div>
          <p className="m-0 text-meta text-text-3">Most shops answer No. You can change this later.</p>
        </fieldset>
        <p className="m-0 text-meta text-text-3">
          It starts with the {voice.name} voice.{voice.minutesPerMinute > 1 ? ` This voice costs a bit more: a 2-minute call uses ${2 * voice.minutesPerMinute} minutes.` : ''} You can pick another voice next.
        </p>
        {point.callable ? null : <Alert kind="info">{point.notCallableReason}</Alert>}
        {formError ? <Alert kind="error">{formError}</Alert> : null}
        {busy ? (
          <p role="status" className="m-0 text-meta text-text-2">
            Setting up your assistant…
          </p>
        ) : null}
        <DialogFooter>
          {onBack ? (
            <Button type="button" variant="secondary" disabled={busy} onClick={onBack}>
              Back
            </Button>
          ) : (
            <DialogClose asChild>
              <Button type="button" variant="secondary" disabled={busy}>
                Cancel
              </Button>
            </DialogClose>
          )}
          <Button type="submit" loading={busy}>
            Create assistant
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
