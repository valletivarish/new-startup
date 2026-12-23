'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CalendarClock, CirclePause, CirclePlay, Copy, Play, RotateCcw, Trash2, Undo2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { sayOf } from '@/components/assistants/assistants-api';
import {
  campaignKey,
  deleteCampaign,
  duplicateCampaign,
  getChecks,
  getPreview,
  isCountChanged,
  isStale,
  move,
  resume,
  start,
  type Campaign,
  type Moved,
} from './api';
import { cancelBody, changedCount, changedQuestion, fromInput, leftOutText, NOBODY, PRACTICE_LINE, minutesWord, peopleWord, scheduleRange, staleName, startBody, startQuestion, toInput, when } from './words';

type Can = (permission: string) => boolean;
type Which = 'start' | 'schedule' | 'cancel' | 'delete' | 'resume' | 'pause' | null;

/** The checks and the preview are asked together, so Start is off for a campaign nobody can be called for. */
export const checksKey = (id: string) => [...campaignKey(id), 'checks'] as const;
export const previewKey = (id: string) => [...campaignKey(id), 'preview'] as const;

/**
 * The buttons the server's `actions` allow, and the words each asks first. Every move sends the revision this page holds:
 * a stale one applies nothing and `onStale` shows who changed it. "Already" is a success.
 */
export function CampaignActions({ c, can, onStale }: { c: Campaign; can: Can; onStale: (name: string) => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<Which>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState<number | null>(null);
  const [at, setAt] = useState('');
  const [latest, setLatest] = useState(false);

  const has = (a: Campaign['actions'][number]) => c.actions.includes(a);
  const run = can('campaigns.run');
  const wantsChecks = has('start') && run;
  const checks = useQuery({ queryKey: checksKey(c.id), queryFn: () => getChecks(c.id), enabled: wantsChecks, staleTime: 5_000 });
  const preview = useQuery({ queryKey: previewKey(c.id), queryFn: () => getPreview(c.id), enabled: open === 'start' || open === 'schedule', staleTime: 0, gcTime: 0 });
  const blocked = checks.data ? !checks.data.ok : checks.isPending;
  const firstProblem = checks.data?.checks.find((k) => !k.ok);
  const newer = (c.assistant?.latestVersionNumber ?? 0) > (c.assistant?.versionNumber ?? 0) && has('useLatestVersion');

  const close = () => {
    setOpen(null);
    setError(null);
    setChanged(null);
  };

  /** Run one move. A success shows the campaign the server sent back; a stale revision shows who changed it. */
  async function go(name: string, request: () => Promise<Moved | Campaign | null>, said: string, then?: (r: Moved | Campaign | null) => void) {
    setBusy(name);
    setError(null);
    try {
      const r = await request();
      // A deleted draft has nothing to ask for again; the page is leaving it.
      if (r !== null) {
        // A move answers with this campaign; a copy answers with the new one.
        if ('campaign' in r) queryClient.setQueryData(campaignKey(c.id), r.campaign);
        void queryClient.invalidateQueries({ queryKey: campaignKey(c.id) });
      }
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      toast.success(r && 'already' in r && r.already ? 'That was already done.' : said);
      close();
      then?.(r);
    } catch (e) {
      if (isStale(e)) {
        close();
        onStale(staleName(e.serverMessage));
      } else if (isCountChanged(e) && (open === 'start' || open === 'schedule')) {
        // The people changed since they looked: ask again with the number the server found.
        const n = changedCount(e.serverMessage) ?? (await getPreview(c.id).then((p) => p.willCall, () => null));
        if (n !== null) setChanged(n);
        void queryClient.invalidateQueries({ queryKey: previewKey(c.id) });
      } else {
        setError(sayOf(e, name));
      }
    } finally {
      setBusy(null);
    }
  }

  const will = changed ?? preview.data?.willCall ?? null;
  const startAt = open === 'schedule' ? fromInput(at) : null;
  const doStart = () =>
    will !== null &&
    void go('start the campaign', () => start(c.id, c.revision, will, startAt ?? undefined), startAt ? `Scheduled for ${when(startAt)}, India time.` : 'Started. The first calls go out in a moment.', () => {
      // Once it has begun, Progress is the page to watch.
      if (!startAt) router.push(`/campaigns/${c.id}/progress`);
    });
  const quick = (action: 'pause' | 'unschedule', said: string) => void go(action === 'pause' ? 'pause it' : 'take it off its schedule', () => move(c.id, action, c.revision), said);
  const copy = () =>
    void go('make a copy', () => duplicateCampaign(c.id), '', (r) => {
      const made = r as Campaign;
      toast.success(`Made “${made.name}”. It is a draft with no lists yet.`);
      router.push(`/campaigns/${made.id}/setup`);
    });

  const practice = c.practice || (checks.data?.checks.some((k) => k.code === 'line' && k.message === PRACTICE_LINE) ?? false);
  const noOne = will === 0;
  const startTitle = changed !== null ? changedQuestion(changed) : will === null ? 'Start this campaign?' : noOne ? NOBODY : startQuestion(will);
  const loadingCount = will === null && !preview.isError;
  const loadingBody = preview.isError ? 'We couldn’t count the people. Close this and try again.' : 'Counting the people…';
  // Paused because the minutes budget ran out: resuming without a bigger budget would pause it again at once.
  const overBudget = c.pauseReason === 'budget_reached' && c.budgetMinutes !== null && (c.minutesUsed ?? 0) >= c.budgetMinutes;

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-start gap-2">
        {has('start') && run ? (
          <Button type="button" disabled={blocked} onClick={() => setOpen('start')}>
            <Play aria-hidden strokeWidth={1.5} />
            Start now
          </Button>
        ) : null}
        {has('schedule') && run ? (
          <Button
            type="button"
            variant="secondary"
            disabled={blocked}
            onClick={() => {
              setAt(toInput(c.startsAt));
              setOpen('schedule');
            }}
          >
            <CalendarClock aria-hidden strokeWidth={1.5} />
            Schedule
          </Button>
        ) : null}
        {has('unschedule') && run ? (
          <Button type="button" variant="secondary" loading={busy === 'take it off its schedule'} onClick={() => quick('unschedule', 'Back to a draft. Nobody is called until you start it.')}>
            <Undo2 aria-hidden strokeWidth={1.5} />
            Back to draft
          </Button>
        ) : null}
        {has('resume') && run ? (
          <Button type="button" onClick={() => (overBudget ? setError(`It used its budget of ${minutesWord(c.budgetMinutes!)}. Raise the minutes budget on Set up, then resume.`) : newer ? setOpen('resume') : void go('resume it', () => resume(c.id, c.revision, false), 'Resumed. Calls continue where they stopped.'))} loading={busy === 'resume it'}>
            <CirclePlay aria-hidden strokeWidth={1.5} />
            Resume
          </Button>
        ) : null}
        {has('pause') && run ? (
          <Button type="button" variant="secondary" loading={busy === 'pause it'} onClick={() => setOpen('pause')}>
            <CirclePause aria-hidden strokeWidth={1.5} />
            Pause
          </Button>
        ) : null}
        {has('retry') && run && c.counts.noConnect > 0 ? (
          <Button asChild>
            <Link href={`/campaigns/${c.id}/progress#try-again`}>
              <RotateCcw aria-hidden strokeWidth={1.5} />
              Try the missed calls again
            </Link>
          </Button>
        ) : null}
        {has('duplicate') && can('campaigns.create') ? (
          <Button type="button" variant="secondary" loading={busy === 'make a copy'} onClick={copy}>
            <Copy aria-hidden strokeWidth={1.5} />
            Make a copy
          </Button>
        ) : null}
        {has('cancel') && run ? (
          <Button type="button" variant="destructive-secondary" onClick={() => setOpen('cancel')}>
            <X aria-hidden strokeWidth={1.5} />
            Cancel campaign
          </Button>
        ) : null}
        {has('delete') && can('campaigns.update') ? (
          <Button type="button" variant="destructive-secondary" onClick={() => setOpen('delete')}>
            <Trash2 aria-hidden strokeWidth={1.5} />
            Delete campaign
          </Button>
        ) : null}
      </div>
      {wantsChecks && firstProblem ? (
        <p className="m-0 text-meta text-text-2">
          Start is grey because: {firstProblem.message} <Link href={`/campaigns/${c.id}/setup`}>Fix it</Link>
        </p>
      ) : null}
      {error && open === null ? <Alert kind="error">{error}</Alert> : null}

      <ConfirmDialog
        open={open === 'start'}
        onOpenChange={(o) => !o && close()}
        tone="real-world"
        title={startTitle}
        body={
          loadingCount ? (
            loadingBody
          ) : noOne ? (
            'Change the lists, or see why people were left out on Set up.'
          ) : (
            <>
              {preview.data && preview.data.reasons.length > 0 ? (
                <span className="mb-2 block">
                  {leftOutText(preview.data)}{' '}
                  {preview.data.reasons.some((r) => r.code === 'no_consent') ? <Link href="/contacts">Say who is OK to call, in Contacts</Link> : <Link href={`/campaigns/${c.id}/setup`}>See who is left out</Link>}
                </span>
              ) : null}
              {startBody(c, practice)}
            </>
          )
        }
        confirmLabel={changed !== null ? `Start with ${changed.toLocaleString('en-IN')}` : practice ? 'Start practice' : 'Start calling'}
        busy={busy === 'start the campaign'}
        confirmDisabled={loadingCount}
        error={error}
        onConfirm={() => (noOne ? close() : doStart())}
      />

      <Dialog open={open === 'schedule'} onOpenChange={(o) => !o && busy === null && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{changed !== null ? changedQuestion(changed) : 'Schedule this campaign'}</DialogTitle>
            <DialogDescription>
              Choose when calling begins, in India time, up to 60 days ahead. Until then nothing is called, and you can take it back to a draft.
              {will !== null && !noOne ? ` ${peopleWord(will)} will be called from then.` : ''}
            </DialogDescription>
          </DialogHeader>
          <Field label="Start" error={startAt && Date.parse(startAt) <= Date.now() ? 'That time has passed. Choose a later one.' : undefined} announce={false} hint={at && startAt ? `${when(startAt)}, India time` : 'Date and time, India time'}>
            <Input type="datetime-local" value={at} {...scheduleRange(new Date())} onChange={(e) => setAt(e.target.value)} />
          </Field>
          {noOne ? <Alert kind="warning">{NOBODY}</Alert> : null}
          {error ? <Alert kind="error">{error}</Alert> : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="secondary" disabled={busy !== null}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="button" loading={busy === 'start the campaign'} disabled={!startAt || Date.parse(startAt) <= Date.now() || will === null || noOne} onClick={doStart}>
              {changed !== null ? `Schedule for ${changed.toLocaleString('en-IN')}` : 'Schedule'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={open === 'resume'} onOpenChange={(o) => !o && busy === null && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Resume this campaign?</DialogTitle>
            <DialogDescription>Calls continue where they stopped. The checks run again first.</DialogDescription>
          </DialogHeader>
          <Checkbox
            checked={latest}
            onChange={(e) => setLatest(e.target.checked)}
            label={`Use the latest published version (version ${c.assistant?.latestVersionNumber}). Calls so far used version ${c.assistant?.versionNumber}.`}
          />
          {error ? <Alert kind="error">{error}</Alert> : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="secondary" disabled={busy !== null}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="button" loading={busy === 'resume it'} onClick={() => void go('resume it', () => resume(c.id, c.revision, latest), 'Resumed. Calls continue where they stopped.')}>
              Resume
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={open === 'pause'}
        onOpenChange={(o) => !o && close()}
        tone="real-world"
        title="Pause this campaign?"
        body="No new calls start. A call already going finishes. You can resume it later."
        confirmLabel="Pause campaign"
        cancelLabel="Keep calling"
        busy={busy === 'pause it'}
        error={error}
        onConfirm={() => quick('pause', 'Paused. No new calls start. A call already going finishes.')}
      />

      <ConfirmDialog
        open={open === 'cancel'}
        onOpenChange={(o) => !o && close()}
        tone="danger"
        title="Cancel this campaign?"
        body={cancelBody(c)}
        confirmLabel="Cancel campaign"
        cancelLabel="Keep it"
        busy={busy === 'cancel it'}
        error={error}
        onConfirm={() => void go('cancel it', () => move(c.id, 'cancel', c.revision), 'Cancelled. Nobody else will be called.')}
      />

      <ConfirmDialog
        open={open === 'delete'}
        onOpenChange={(o) => !o && close()}
        tone="danger"
        title="Delete this campaign?"
        body="The campaign and its settings are removed. Your lists and the people in them are not touched. This can’t be undone."
        confirmLabel="Delete campaign"
        busy={busy === 'delete it'}
        error={error}
        onConfirm={() => void go('delete it', () => deleteCampaign(c.id), 'Campaign deleted.', () => {
          // Back must not show the campaign that is gone.
          queryClient.removeQueries({ queryKey: campaignKey(c.id) });
          router.push('/campaigns');
        })}
      />
    </div>
  );
}
