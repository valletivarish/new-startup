'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowRight, CircleCheck, CircleDashed, Mic, PenLine } from 'lucide-react';
import { useTelephony } from '@/features/telephony/use-telephony';
import { RealCallsOff } from '@/components/calling/real-calls-off';
import { ReceptionistSection } from '@/components/settings/receptionist';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/notice';
import { StatusBadge } from '@/components/ui/state-tag';
import { SCREENING_LANGUAGE_LABEL } from '@/lib/api';
import { useUnsavedChangesGuard } from '@/lib/drafts';
import { VOICES, DEFAULT_VOICE } from '@/lib/voices';
import { assistantKey } from './assistant-page';
import {
  callLimits,
  changeState,
  duplicateAssistant,
  getAssistant,
  isStale,
  assistantSourcesKey,
  listAssistantSources,
  practiceStatus,
  publishCheck,
  publishDraft,
  saveDraft,
  sayOf,
  type AssistantConfig,
  type AssistantDetail,
  type PublishProblem,
} from './assistants-api';
import { ActionsStep } from './actions-step';
import { CalendarBanner } from './calendar-banner';
import { KnowledgeStep } from './knowledge-step';
import { ReadyPanel } from './ready-panel';
import { SetupCard } from './setup-card';
import { QuestionsStep } from './questions-step';
import { GoalStep, SoundStep, variableKeys } from './setup-steps';
import { useStartingPoints } from './starting-points';
import { VersionsCard } from './versions-card';
import { FALLBACK_LABEL, cleanConfig, isLanguage, limitProblems, minutesLeft, nextStep, targetOf, NO_DOCUMENTS_CHOSEN, withDocumentsCheck } from './words';

type Can = (permission: string) => boolean;

/** Set up: the parts in one column, and beside them what is missing before it can go live. What is saved is the draft. */
export function SetupView({ a, can }: { a: AssistantDetail; can: Can }) {
  const [open, setOpen] = useState<string | null>(null);
  const base = a.draft?.configuration ?? a.published?.configuration;
  if (!base) {
    return a.status === 'archived' ? (
      <Alert kind="info">This assistant is archived, so there are no settings to change.</Alert>
    ) : (
      <Alert kind="error">This assistant has no settings to show. Reload the page.</Alert>
    );
  }
  const key = `${a.draft?.versionId}:${a.draft?.revision}:${a.published?.versionId}:${a.status}`;
  return <SetupForm key={key} a={a} can={can} base={base} open={open} setOpen={setOpen} />;
}

function SetupForm({
  a,
  can,
  base,
  open,
  setOpen,
}: {
  a: AssistantDetail;
  can: Can;
  base: AssistantConfig;
  open: string | null;
  setOpen: (id: string | null) => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [config, setConfig] = useState<AssistantConfig>(base);
  const [busy, setBusy] = useState<'save' | 'publish' | 'pause' | 'copy' | 'archive' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState<string | null>(null);

  const canEdit = can('agents.update') && a.status !== 'archived';
  const dirty = JSON.stringify(config) !== JSON.stringify(base);
  useUnsavedChangesGuard(dirty);
  const tooLong = limitProblems(config);

  const telephony = useTelephony();
  const realCallsOff = Boolean(telephony.data && !telephony.data.openOutbound);
  const points = useStartingPoints(can('agents.read'));
  const point = points.data?.startingPoints.find((p) => p.key === config.startingPoint);
  const lang = config.identity.primaryLanguage.slice(0, 2).toLowerCase();
  const keys = variableKeys(config, point?.contactFields.map((f) => f.key) ?? []);
  const limits = useQuery({ queryKey: ['call-limits'], queryFn: callLimits, enabled: can('usage.read'), staleTime: 60_000 });
  const practice = useQuery({ queryKey: ['assistant-practice', a.id], queryFn: () => practiceStatus(a.id), enabled: can('agents.test') });
  const check = useQuery({
    queryKey: ['assistant-check', a.id, a.draft?.revision ?? 0, a.published?.versionId ?? 0],
    queryFn: () => publishCheck(a.id),
    enabled: can('agents.read') && a.status !== 'archived',
  });
  const chosen = useQuery({ queryKey: assistantSourcesKey(a.id), queryFn: () => listAssistantSources(a.id), enabled: can('agents.read') }).data?.sources.length;
  const problems = withDocumentsCheck(check.data ? check.data.problems.filter((p) => p.code !== 'no_draft') : null, Boolean(point?.needs?.includes('documents')), chosen);

  const edit = (change: (c: AssistantConfig) => AssistantConfig) => {
    setError(null);
    setConfig(change);
  };

  /** The draft's new revision, or null when nothing was saved (the reason is on screen). */
  async function save(): Promise<number | null> {
    if (Object.keys(tooLong).length) {
      setError('Some text is longer than it can be. Shorten it where it says so, then save.');
      return null;
    }
    setBusy('save');
    setError(null);
    setStale(null);
    try {
      const saved = await saveDraft(a.id, cleanConfig(config), a.draft?.revision ?? null);
      await queryClient.fetchQuery({ queryKey: assistantKey(a.id), queryFn: () => getAssistant(a.id), staleTime: 0 });
      void queryClient.invalidateQueries({ queryKey: ['assistants'] });
      toast.success('Saved. Calls keep using the live version until you make your changes live.');
      return saved.revision;
    } catch (e) {
      if (isStale(e)) setStale(sayOf(e, 'save the draft'));
      else setError(sayOf(e, 'save the draft'));
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function publish() {
    let revision = a.draft?.revision ?? null;
    if (dirty) {
      revision = await save();
      if (revision === null) return;
    }
    if (revision === null) return;
    setBusy('publish');
    setError(null);
    setStale(null);
    try {
      const fresh = await publishCheck(a.id);
      if (!fresh.ok || problems?.some((p) => p.code === NO_DOCUMENTS_CHOSEN.code)) {
        void queryClient.invalidateQueries({ queryKey: ['assistant-check', a.id] });
        const n = fresh.problems.length || 1;
        toast.error(`${n === 1 ? '1 thing needs' : `${n} things need`} fixing before it can go live.`);
        return;
      }
      await publishDraft(a.id, revision);
      void queryClient.invalidateQueries({ queryKey: assistantKey(a.id) });
      void queryClient.invalidateQueries({ queryKey: ['assistants'] });
      toast.success(realCallsOff ? 'It is live for practice only. Real calls are not switched on yet.' : 'It is live. New calls use these settings.');
    } catch (e) {
      if (isStale(e)) setStale(sayOf(e, 'publish'));
      else {
        void queryClient.invalidateQueries({ queryKey: ['assistant-check', a.id] });
        setError(sayOf(e, 'publish'));
      }
    } finally {
      setBusy(null);
    }
  }

  async function pause() {
    setBusy('pause');
    try {
      await changeState(a.id, a.status === 'paused' ? 'publish' : 'pause');
      await queryClient.invalidateQueries({ queryKey: assistantKey(a.id) });
      void queryClient.invalidateQueries({ queryKey: ['assistants'] });
      toast.success(a.status === 'paused' ? 'Switched back on.' : 'Paused. It takes no new calls.');
    } catch (e) {
      setError(sayOf(e, a.status === 'paused' ? 'resume it' : 'pause it'));
    } finally {
      setBusy(null);
    }
  }

  async function copy() {
    setBusy('copy');
    try {
      const made = await duplicateAssistant(a.id);
      void queryClient.invalidateQueries({ queryKey: ['assistants'] });
      toast.success(`Made “${made.name}”. It is not live until you make it live.`);
      router.push(`/assistants/${made.id}/setup`);
    } catch (e) {
      setError(sayOf(e, 'make a copy'));
    } finally {
      setBusy(null);
    }
  }

  async function archive() {
    setBusy('archive');
    try {
      await changeState(a.id, 'archive');
      void queryClient.invalidateQueries({ queryKey: ['assistants'] });
      toast.success('Archived. Its calls and results are still here.');
      router.push('/assistants');
    } catch (e) {
      throw new Error(sayOf(e, 'archive it'));
    } finally {
      setBusy(null);
    }
  }

  function jump(p: PublishProblem) {
    const t = targetOf(p);
    setOpen(t.step);
    window.setTimeout(() => {
      const el = document.getElementById(t.id);
      el?.focus();
      el?.scrollIntoView({ block: 'center' });
    }, 80);
  }

  const card = (id: string) => ({ id, open: (open ?? 'goal') === id, onToggle: () => setOpen((open ?? 'goal') === id ? '' : id) });
  const voice = VOICES[(config.identity.voice ?? DEFAULT_VOICE) as keyof typeof VOICES];
  const stepProps = { config, edit, canEdit, problems: tooLong };
  const line = nextStep({
    canEdit: can('agents.update'),
    dirty,
    status: a.status,
    hasDraft: a.draft !== null,
    hasUnpublishedChanges: a.hasUnpublishedChanges,
    problems,
    incoming: config.direction === 'incoming',
  });
  const unsaved = dirty ? <StatusBadge tone="warning" icon={PenLine}>Not saved yet</StatusBadge> : null;
  const done = (ok: boolean, text: string) => <StatusBadge tone={ok ? 'success' : 'neutral'} icon={ok ? CircleCheck : CircleDashed}>{text}</StatusBadge>;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_19rem] xl:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="min-w-0 space-y-6">
        {stale ? (
          <Alert
            kind="warning"
            title="Someone else changed this"
            action={
              <Button type="button" variant="secondary" size="sm" onClick={() => void queryClient.invalidateQueries({ queryKey: assistantKey(a.id) }).then(() => setStale(null))}>
                Reload
              </Button>
            }
          >
            {stale}
          </Alert>
        ) : null}
        {error ? <Alert kind="error">{error}</Alert> : null}
        <CalendarBanner use={Boolean(config.calendar)} can={can} />
        {a.status === 'archived' ? <Alert kind="info">This assistant is archived. Make a copy of it to keep working.</Alert> : null}

        <SetupCard
          {...card('goal')}
          need="Needed"
          title="What the call does"
          description="What the call is for, what it says first and last, and anything else it should follow."
          badge={dirty ? unsaved : done(Boolean(config.purpose.trim() && config.conversation.greeting.trim()), config.purpose.trim() && config.conversation.greeting.trim() ? 'Done' : 'Write what the call is for and a greeting')}
        >
          <GoalStep {...stepProps} keys={keys} />
        </SetupCard>

        {point?.sharedSettings === 'receptionist' && can('organization.read') ? (
          <section aria-labelledby="shared-title" className="grid gap-3">
            <div>
              <h2 id="shared-title" className="m-0 text-title font-semibold text-text">
                Hours, notes and messages
              </h2>
              <p className="mb-0 mt-1 max-w-[65ch] text-text-2">
                What it tells callers, when it books, and who gets the messages. These are the same settings as Settings, Incoming calls. This part has its own Save button.
              </p>
            </div>
            <ReceptionistSection canEdit={can('organization.update')} linkToAssistant={false} />
          </section>
        ) : null}

        <SetupCard
          {...card('questions')}
          need="Optional"
          title="Questions and results"
          description="What it asks, what it saves from the answers, and how each call can end. You can skip this."
          badge={done(config.outcomes.length > 0, `${config.fields.length} ${config.fields.length === 1 ? 'question' : 'questions'}, ${config.outcomes.length} ${config.outcomes.length === 1 ? 'result' : 'results'}`)}
        >
          <QuestionsStep {...stepProps} />
        </SetupCard>

        <SetupCard
          {...card('knowledge')}
          need="Optional"
          title="Files it can read"
          description="The documents it may answer from, and what it does when the answer is not there."
          badge={done((chosen ?? 0) > 0, `${(chosen ?? 0)} ${(chosen ?? 0) === 1 ? 'group of documents' : 'groups of documents'}, ${FALLBACK_LABEL[config.fallback].toLowerCase()} if unsure`)}
        >
          <KnowledgeStep {...stepProps} agentId={a.id} can={can} handoverAvailable={points.data?.handoverAvailable ?? false} needsDocuments={Boolean(point?.needs?.includes('documents'))} />
        </SetupCard>

        <SetupCard
          {...card('actions')}
          need="Optional"
          title="Check or change something in your own system"
          description="During a call it can look something up or change something in a system you already use, and book into your calendar. Your programmer can set this up."
          badge={done(Boolean(config.actions?.length) || Boolean(config.calendar), `${config.actions?.length ?? 0} ${config.actions?.length === 1 ? 'action' : 'actions'}${config.calendar ? ', calendar on' : ''}`)}
        >
          <ActionsStep {...stepProps} can={can} showCalendar={point?.sharedSettings !== 'receptionist'} needsCalendar={Boolean(point?.needs?.includes('calendar'))} />
        </SetupCard>

        <SetupCard
          {...card('sound')}
          need="Needed"
          title="How it sounds"
          description="The language and the voice. Play a voice to hear it."
          badge={done(true, `${voice?.name ?? 'Voice'}, ${isLanguage(lang) ? SCREENING_LANGUAGE_LABEL[lang] : lang.toUpperCase()}`)}
        >
          <SoundStep
            {...stepProps}
            longestSeconds={limits.data?.longestCallSeconds ?? null}
            defaultVoice={points.data ? { name: points.data.defaultVoice.name, minutesPerMinute: points.data.defaultVoice.minutesPerMinute } : null}
          />
        </SetupCard>

        <SetupCard
          {...card('hear')}
          need="Optional"
          title="Hear a practice call"
          description="Talk to it in your browser, or type to it. No phone rings."
        >
          {can('agents.test') ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button asChild>
                <Link href={`/assistants/${a.id}/practice`}>
                  <Mic aria-hidden strokeWidth={1.5} />
                  Hear a practice call
                </Link>
              </Button>
              {practice.data ? (
                <span className="text-meta text-text-3">
                  {practice.data.freeSecondsLeft > 0 ? `${minutesLeft(practice.data.freeSecondsLeft)} of free practice left` : practice.data.canPractise ? 'Practice now uses your minutes' : null}
                </span>
              ) : null}
            </div>
          ) : (
            <p className="m-0 text-text-2">You can read how it sounds on the Practice tab. Someone with practice access can talk to it.</p>
          )}
          {dirty ? <p className="mb-0 mt-3 text-meta text-text-3">Practice uses what you last saved. Save your changes first to hear them.</p> : null}
        </SetupCard>

        <SetupCard
          {...card('people')}
          need={config.direction === 'incoming' ? 'Needed' : 'Optional'}
          title={config.direction === 'incoming' ? 'Your phone number' : 'Who to call'}
          description={
            config.direction === 'incoming'
              ? 'People ring your number, and this assistant answers.'
              : 'A campaign chooses the people it calls. Here you can see who it has called and phone one person.'
          }
        >
          <div className="flex flex-wrap gap-2">
            {config.direction === 'incoming' ? (
              realCallsOff ? <RealCallsOff /> : (
                <Button asChild variant="secondary">
                  <Link href="/settings/calling">
                    Choose the phone number
                    <ArrowRight aria-hidden strokeWidth={1.5} />
                  </Link>
                </Button>
              )
            ) : (
              <>
                <Button asChild variant="secondary">
                  <Link href={`/assistants/${a.id}/people`}>
                    See who it has called
                    <ArrowRight aria-hidden strokeWidth={1.5} />
                  </Link>
                </Button>
                {can('contacts.read') ? (
                  <Button asChild variant="tertiary">
                    <Link href="/contacts">Everyone you can call</Link>
                  </Button>
                ) : null}
              </>
            )}
          </div>
        </SetupCard>

        <section id="versions" className="scroll-mt-6 rounded-card border border-border bg-canvas p-5 sm:p-6">
          <details>
            <summary id="versions-title" className="cursor-pointer text-title font-semibold text-text">Earlier versions</summary>
            <p className="mb-0 mt-3 max-w-[65ch] text-text-2">Every time you make it live, that version is kept. Going back to an earlier one makes a new live version, so nothing is lost.</p>
            <div className="mt-5">
              <VersionsCard id={a.id} canRestore={can('agents.deploy') && a.status !== 'archived'} reloadKey={versionsKey(a)} />
            </div>
          </details>
        </section>
      </div>

      <ReadyPanel
        state={a}
        line={line}
        problems={problems}
        checking={check.isPending && check.fetchStatus !== 'idle'}
        realCallsOff={realCallsOff}
        dirty={dirty}
        hasDraft={a.draft !== null}
        busy={busy}
        can={{
          update: canEdit,
          deploy: can('agents.deploy'),
          pause: can('agents.pause'),
          create: can('agents.create'),
          archive: can('agents.archive'),
        }}
        onSave={() => void save()}
        onPublish={() => void publish()}
        onJump={jump}
        onPause={() => void pause()}
        onCopy={() => void copy()}
        onArchive={archive}
      />
    </div>
  );
}

const versionsKey = (a: AssistantDetail) => `${a.draft?.revision ?? 0}:${a.published?.versionId ?? 0}`;
