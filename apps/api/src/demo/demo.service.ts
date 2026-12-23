/**
 * The live demo on the website (BRD 01 A9): a visitor with no account presses one button and talks to HRVoice in the
 * browser for about two minutes. Nothing is filled in, and no phone rings.
 *
 * HRVoice asks them to introduce themselves and say what they have worked on. A job that fits them is made up from that
 * (demo-job.ts) while they wait, and from there it is the hiring call a customer gets: the same script (provision-config), the same voice service, the same answers, summary
 * and check against the job afterwards. The visitor plays the applicant and can ask about the job or about HRVoice.
 * The premium voice speaks while it has credit and is working; otherwise the call is made in our Google voice, so the demo stays open.
 *
 * Nothing said is written down. The result lives in this process and is gone within ten minutes; the database keeps a
 * hashed address, the seconds and the cost, for the limits below.
 * ponytail: memory of one API process; with a second one the result must move to a shared store.
 */

import { createHmac, randomUUID } from 'node:crypto';
import { sql, withoutTenantContext, type Database, type TenantTransaction } from '@platform/db';

import { STOP_CALLING } from '../calls/call-tools.js';
import type { Env } from '../config.js';
import { loadRates } from '../costs/costs.service.js';
import { priceCall } from '../costs/pricing.js';
import { ApiError } from '../errors.js';
import { evaluateFit, type CallFit } from '../hiring/requirements.js';
import { extractScreeningResult } from '../hiring/screening-extract.js';
import { voiceSpeaker } from '../hiring/voice.js';
import { googleVoiceId } from '../providers/elevenlabs/voice-session.service.js';
import { DEFAULT_CALLING_WINDOW, IST_DAY_START } from '../integrations/calling-hours.js';
import { llmConfig } from '../llm/registry.js';
import { buildVoiceProvisionConfig } from '../providers/elevenlabs/provision-config.js';
import { PREMIUM_VOICE_ENGINE, premiumVoiceCredit } from '../providers/elevenlabs/voice-credit.js';
import { browserStreamUrl, callVoice } from '../providers/own-loop/call-voice.js';
import type { CallPlan, CallResult } from '../providers/own-loop/own-loop.service.js';
import type { ToolSchema } from '../receptionist/tools.js';
import { DEMO_COMPANY, makeUpJob, type DemoJob } from './demo-job.js';

export const DEMO_PREFIX = 'demo-';
/** Asked to wrap up at this point, so the goodbye is said by two minutes (the voice service cuts the line 30 s later). */
const TALK_SECONDS = 90;
/** What a conversation is counted at until its real cost is known. */
const HOLD_INR = 8;
const AT_ONCE = 5;
/** Starts one address may leave unjoined in an hour on top of its conversations; a start nobody joins costs a hold for a minute. */
const UNJOINED_EXTRA = 3;
/** Most plans kept in memory at once. */
const MAX_PLANS = 200;
const KEEP_MS = 10 * 60_000;
/** A start can be joined this long; a place nobody joined within it is free again. */
const JOIN_SECONDS = 60;
/** Longest a joined conversation can still be running. */
const LIVE_MS = 3 * 60_000;
/** Characters of credit under which the premium voice might stop in the middle of a conversation. */
const MIN_VOICE_CREDIT = 3_000;

/** The demo is always the woman's voice, whatever the default for customers becomes (founder, 23 Dec 2026). */
const VOICE = 'anika';
const GREETING =
  "Hi, I'm calling from HRVoice, I'm an automated assistant for the hiring team. So, tell me a bit about yourself. What do you do, and what have you worked on?";

export const SET_UP_JOB = 'set_up_job';
const SET_UP_JOB_TOOL: ToolSchema = {
  name: SET_UP_JOB,
  description: 'Finds the opening that fits this person: its facts and the three questions to ask them. Call it as soon as they have introduced themselves, and again only if they ask to be called about a different job.',
  properties: {
    job: { type: 'string', description: 'The work they do, or the job they want if they said so, in two to six words, with the level or the city if they said one, in English. Example: "senior Java developer in Pune"', maxLength: 120 },
    introduction: { type: 'string', description: 'Everything they said about themselves and their work: years, employers, projects, tools, duties, studies. In English, close to their own words, adding nothing', maxLength: 700 },
  },
  required: ['job', 'introduction'],
  holdLine: 'Okay, one second, let me pull up the role.',
};
/** A visitor may change their mind; each one costs a model call. */
const MAX_JOBS = 3;

/** How a recruiter talks, given with the job so the model reads it right before every reply that follows. */
const MANNER = [
  'Talk, do not read: this is one person on the phone with another. Use "I\'m", "you\'d", "that\'s", "we\'ve got". Short, loose sentences; half a sentence is fine. Start with "So", "And" or "Okay, so" now and then.',
  'After about every second answer, react in two to five words before you go on, a different way each time: "Oh, two lakh a day." "Right, so mostly ICU." "Hmm, okay." After the others go straight to the next question. Never the same form twice ("X, okay." and then "Y, okay."), never praise, never a summary of the answer.',
  'The questions above are what you want to find out, not lines to read. Say each one the way you would ask a colleague: "So that payment service, which part of it was yours?", "And duplicates, how do you deal with those?", "How soon could you join, if it works out?"',
  'Never say: "if selected", "if you are selected", "regarding", "position", "could you please", "assist", "specific", "at this time", "great", "good", "perfect", "that is helpful".',
  'If you come back to a question, say it in a few new words ("Right, so, the training part?"); after the second time, only answer what they ask until they stop asking. When you have answered a question of theirs at the end, ask "Anything else?" once at most. Use their name only if they said it, once or twice in the call.',
  'Close like a person: "Okay, that\'s all from my side. The team will get back to you in about three working days. Thanks, bye!"',
].join(' ');

/** What this call does differently from a customer's: the job comes from their introduction, it is short, and it may talk about HRVoice. */
const DEMO_RULES = [
  '## This call (these lines win over anything else that differs)',
  'A visitor on the HRVoice website is trying a hiring call and plays the applicant. They know it.',
  `1. Your opening line has asked them to introduce themselves. As soon as they have said what they do or what they have worked on, even in one short sentence, call ${SET_UP_JOB} without saying anything first: "Okay, one second, let me pull up the role" is said for you. Do not ask which role or city they want. If they only greet you or ask whether this works, answer in three words and ask again what they do. If they give a name and no work, ask once, "And what work do you do?". If they would rather not say, or say anything will do, use "sales executive". If they own or run a business, the job is running one like it, for example "furniture shop manager".`,
  `2. When ${SET_UP_JOB} answers, you are the hiring team of the company in its answer, phoning this person about that opening, and you stay that until the end. Its answer is the job details: everything you say about the job comes from there. Say in one short, spoken sentence which company it is for and which opening, such as "So this is for City Foods, we've got a store manager opening in Pune", and ask the first question. You have already said that you are calling from HRVoice: do not say again where you are calling from. Do not mention a demo, a website or making anything up.`,
  '3. This is an interview about THEIR work. Ask its three questions, one at a time, in order, in your own words, and tie them to what they told you, using the names of the projects, tools and places they said. Never ask for something they have already told you: skip that question. You are a recruiter who knows this work, not a form: show you listened by a detail of what they said, or just ask the next thing. Never praise or rate an answer: no "great", "perfect", "excellent", "impressive", "that makes sense", "solid", "good approach". When an answer about their work is short or vague, ask one short follow-up about it, once in the whole call. Leave out all the other standard screening topics.',
  '4. They may ask about the job at any moment. Answer that first, in one short sentence, then go back to where you were. Never say a question again in the same words: the second time say it shorter and differently ("So, how long have you been driving?"). When they ask one thing after another, just answer and stop; go back to your question once they pause. Never tell them to wait with a question.',
  '5. They may ask about HRVoice itself: this one other subject is allowed. Answer in one or two short sentences, only from these facts, then carry on. HRVoice phones job applicants and customers for a business, asks the questions the business chose, answers theirs, and gives the team the answers, each of their requirements checked against what was said, a summary and the written conversation. It never picks or rejects anybody: the team decides. It costs 4 rupees a minute or less, plus GST, with a standard voice; the voice they are hearing is a premium one, which uses one and a half times the minutes. It speaks English and ten Indian languages. To use it for their own business they create an account with the button on this page.',
  '6. If they say they are not looking for a job, only looking at HRVoice, or are the one who hires, stop interviewing at once: say that is fine, tell them in one sentence what their team would get after a call like this, and ask what they want to know. If they want another language or another kind of call, say this one is a hiring call in English and that they can try the others after creating an account. If they want to be called about another job, set that one up and start again from there.',
  '7. Keep every turn under 25 words; the whole call is under two minutes. After the third answer ask once whether they want to know anything about the job, and answer what they ask. Then say that the hiring team will get back to them within three working days, and goodbye.',
].join('\n');

export interface DemoStatus {
  open: boolean;
  /** Why it is closed, in words the page can show. */
  message: string | null;
}

/** The made-up job as the page shows it: during the call, and beside the result. */
export type DemoJobShown = Pick<DemoJob, 'company' | 'title' | 'city' | 'facts'>;

export type DemoResult =
  | { state: 'talking' | 'writing' | 'failed'; job: DemoJobShown | null }
  | {
      state: 'ready';
      job: DemoJobShown | null;
      summary: string | null;
      /** The answers checked against what the job needs, as the hiring team sees it. */
      fit: CallFit | null;
      answers: { question: string; answer: string | null }[];
      turns: { role: 'assistant' | 'person'; message: string; at: number | null }[];
    };

export interface DemoService {
  status(): Promise<DemoStatus>;
  start(ip: string): Promise<{ id: string; streamUrl: string }>;
  result(id: string): DemoResult;
  /** The voice service's side: the plan, one of its tools, and how the call went. */
  getCallPlan(callId: string): Promise<CallPlan & { mainVoiceOnly: true }>;
  runCallTool(callId: string, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>>;
  saveCallResult(callId: string, result: CallResult): Promise<void>;
}

const CLOSED = 'The live demo is closed right now. You can play the sample call, or create an account and practise for free.';
const FULL = 'The live demo has reached its limit for today. It opens again tomorrow. You can play the sample call until then.';
const BUSY = 'All the demo lines are in use. Try again in two minutes.';

interface Entry {
  plan: CallPlan & { mainVoiceOnly: true };
  startedAt: number;
  joined?: boolean;
  job: DemoJob | null;
  jobsMade: number;
  /** The job being made up right now: somebody may hang up before it is there. */
  making?: Promise<unknown>;
  result: DemoResult;
}

const shown = (job: DemoJob | null): DemoJobShown | null => job && { company: job.company, title: job.title, city: job.city, facts: job.facts };

/** One address: an IPv6 visitor holds a whole /64, so the last half of it is not looked at. */
export function addressOf(ip: string): string {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head = '', tail = ''] = ip.split('%')[0]!.split('::');
  const first = head ? head.split(':') : [];
  const last = tail ? tail.split(':') : [];
  const all = ip.includes('::') ? [...first, ...Array<string>(Math.max(0, 8 - first.length - last.length)).fill('0'), ...last] : first;
  return all.slice(0, 4).map((x) => (x || '0').toLowerCase().replace(/^0+(?=.)/, '')).join(':');
}

export function createDemoService(deps: {
  database: Database;
  env: Env;
  fetch?: typeof fetch;
  now?: () => number;
  /** Conversations an address may have in an hour. */
  perHour?: number;
}): DemoService {
  const { database, env } = deps;
  const now = deps.now ?? Date.now;
  // Outside production our own team tries it all day from one address.
  const perHour = deps.perHour ?? (env.NODE_ENV === 'production' ? 2 : 50);
  const calls = new Map<string, Entry>();
  const db = <T>(fn: (tx: TenantTransaction) => Promise<T>) => withoutTenantContext(database.db, fn);

  /** The premium voice failed on two demo calls in a row: the Google voice speaks until then, whatever the credit says. One failure can be bad luck. */
  let voiceDownUntil = 0;
  let voiceFailures = 0;
  let credit: { ok: boolean; until: number } = { ok: false, until: 0 };

  async function voiceReady(): Promise<boolean> {
    if (voiceDownUntil > now()) return false;
    if (credit.until > now()) return credit.ok;
    // Cannot tell: open. A voice that fails closes the demo itself.
    const left = await premiumVoiceCredit(env, deps.fetch);
    const ok = left === null || left >= MIN_VOICE_CREDIT;
    credit = { ok, until: now() + (ok ? 5 : 1) * 60_000 };
    return ok;
  }

  const joined = sql`(connected or started_at > now() - make_interval(secs => ${JOIN_SECONDS}))`;
  /** Whether today's money and the lines have room for one more; the sentence when they do not. */
  async function noRoom(tx: TenantTransaction): Promise<string | null> {
    const rows = await tx.execute<{ spent: number; live: number }>(sql`
      select coalesce(sum(cost_inr) filter (where started_at >= ${IST_DAY_START}), 0)::float8 as spent,
             (count(*) filter (where connected and seconds is null and started_at > now() - make_interval(secs => ${LIVE_MS / 1000})))::int as live
      from demo_calls where ${joined} and started_at > now() - interval '2 days'`);
    if ((rows[0]?.spent ?? 0) + HOLD_INR > env.DEMO_DAILY_CAP_INR) return FULL;
    return (rows[0]?.live ?? 0) >= AT_ONCE ? BUSY : null;
  }

  async function closedBecause(): Promise<string | null> {
    if (!env.VOICE_OWN_LOOP_ENABLED || env.DEMO_DAILY_CAP_INR <= 0) return CLOSED;
    return db(noRoom);
  }

  const entryOf = (callId: string): Entry => {
    const entry = calls.get(callId);
    if (!entry) throw ApiError.notFound('Call');
    return entry;
  };
  const idOf = (callId: string) => callId.slice(DEMO_PREFIX.length);

  /** Counted and claimed under one lock, so two starts at once cannot both take the last place. */
  async function claim(id: string, ip: string): Promise<void> {
    const visitor = createHmac('sha256', env.BETTER_AUTH_SECRET).update(`demo:${addressOf(ip)}`).digest('hex').slice(0, 32);
    await db(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('demo_calls'))`);
      await tx.execute(sql`delete from demo_calls where started_at < now() - interval '30 days'`);
      const mine = await tx.execute<{ n: number; total: number; wait: number }>(sql`
        select (count(*) filter (where ${joined}))::int as n, count(*)::int as total,
               ceil(extract(epoch from min(started_at) + interval '1 hour' - now()) / 60)::int as wait
        from demo_calls where visitor = ${visitor} and started_at > now() - interval '1 hour'`);
      if ((mine[0]?.n ?? 0) >= perHour || (mine[0]?.total ?? 0) >= perHour + UNJOINED_EXTRA) {
        const minutes = Math.max(1, mine[0]!.wait);
        throw new ApiError('rate_limited', `You've used your demo calls for this hour. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, or create an account and practise for free.`);
      }
      const full = await noRoom(tx);
      if (full) throw new ApiError('not_available', full);
      await tx.execute(sql`insert into demo_calls (id, visitor, cost_inr) values (${id}, ${visitor}, ${HOLD_INR})`);
    });
  }

  function planOf(id: string, premium: boolean): Entry['plan'] {
    const { sttProvider, ...main } = callVoice('en', VOICE);
    const { engine, voiceId } = premium ? main : { engine: 'own_loop_google_voice' as const, voiceId: googleVoiceId('en', VOICE) };
    const script = buildVoiceProvisionConfig({
      agentPurpose: 'Screen candidates against the job description and requirements.',
      agentType: 'hiring',
      organizationName: DEMO_COMPANY,
      greeting: GREETING,
      primaryLanguage: 'en-IN',
    });
    return {
      voiceSessionId: id,
      engine,
      language: 'en',
      prompt: [script.agentPrompt, DEMO_RULES].join('\n\n'),
      firstMessage: script.firstMessage,
      closing: '',
      voiceId,
      ttsModel: 'chirp3_hd',
      voiceStyle: 'warm',
      pace: 'normal',
      speaker: voiceSpeaker(VOICE),
      sttProvider,
      questions: [], // come with the job
      maxCallSeconds: TALK_SECONDS,
      record: false,
      kind: 'screening',
      outcomes: [],
      fallback: null,
      tools: [SET_UP_JOB_TOOL],
      callingHours: DEFAULT_CALLING_WINDOW,
      canCallBack: false,
      mainVoiceOnly: true,
    };
  }

  return {
    async status() {
      const message = await closedBecause();
      return { open: message === null, message };
    },

    async start(ip) {
      const closed = await closedBecause();
      if (closed) throw new ApiError('not_available', closed);
      if (calls.size >= MAX_PLANS) throw new ApiError('not_available', BUSY);

      const id = randomUUID();
      const callId = `${DEMO_PREFIX}${id}`;
      await claim(id, ip);
      calls.set(callId, { plan: planOf(id, await voiceReady()), startedAt: now(), job: null, jobsMade: 0, result: { state: 'talking', job: null } });
      setTimeout(() => calls.delete(callId), KEEP_MS).unref();
      return { id: callId, streamUrl: browserStreamUrl(env) };
    },

    result: (id) => entryOf(id).result,

    async getCallPlan(callId) {
      const entry = entryOf(callId);
      const age = now() - entry.startedAt;
      if (entry.result.state !== 'talking' || age > (entry.joined ? LIVE_MS : JOIN_SECONDS * 1000)) throw ApiError.notFound('Call');
      // The money and the line are used from here on, so the line is taken here, under the same lock as a start: many starts
      // made together cannot all be joined. The day's money was held at the start and is held as long as it can be joined.
      const taken = await db(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('demo_calls'))`);
        return tx.execute(sql`
          update demo_calls set connected = true where id = ${idOf(callId)} and (connected or
            (select count(*) from demo_calls where connected and seconds is null and started_at > now() - make_interval(secs => ${LIVE_MS / 1000})) < ${AT_ONCE})
          returning id`);
      });
      if (taken.length === 0) throw new ApiError('not_available', BUSY);
      entry.joined = true;
      return entry.plan;
    },

    async runCallTool(callId, name, args) {
      const entry = entryOf(callId);
      if (name === STOP_CALLING) return { ok: true };
      if (name !== SET_UP_JOB) throw ApiError.notFound('Call');
      if (entry.jobsMade >= MAX_JOBS) return { ok: false, error: 'No more jobs on this call. Carry on with the one you have.' };
      entry.jobsMade++;
      const said = (key: string) => (typeof args[key] === 'string' ? args[key] : '');
      const making = makeUpJob({ job: said('job'), about: said('introduction') }, llmConfig(env)).then((made) => {
        entry.job = made ?? entry.job;
        return made;
      });
      entry.making = making;
      const job = await making;
      if (!job) return { ok: false, error: 'That is not work this call can be about. Ask them, kindly and in one short sentence, what other work they do.' };
      if (entry.result.state === 'talking') entry.result = { state: 'talking', job: shown(job) };
      return {
        ok: true,
        company: job.company,
        job: job.title,
        city: job.city,
        details: Object.fromEntries(job.facts.map((f) => [f.label, f.text])),
        questions: job.questions.slice(1).map((q) => q.label), // the introduction is already said
        now: `You are the ${job.company} hiring team. Say which opening this is and ask the first question.`,
        // Read right before every reply that follows, so it is kept better than the same words far above.
        manner: MANNER,
      };
    },

    async saveCallResult(callId, result) {
      const entry = entryOf(callId);
      if (entry.result.state !== 'talking') return; // the voice service sends a result again when our answer was slow
      if (entry.plan.engine === PREMIUM_VOICE_ENGINE) voiceFailures = result.failedSuppliers?.includes('speaking') ? voiceFailures + 1 : 0;
      if (voiceFailures > 0) credit.until = 0; // the credit may be what ran out: looked at again before the next call
      if (voiceFailures >= 2) voiceDownUntil = now() + 15 * 60_000;
      const turns = result.transcript.filter((t) => t.message.trim());
      entry.result = { state: result.endedReason === 'engine_error' ? 'failed' : 'writing', job: shown(entry.job) };
      const { plan } = entry;
      // A cost that cannot be saved leaves the estimate standing; the visitor's result does not wait for it.
      await db(async (tx) => {
        const price = priceCall(
          { engine: plan.engine === PREMIUM_VOICE_ENGINE ? PREMIUM_VOICE_ENGINE : 'own_loop_google_voice', callSeconds: result.durationSeconds, telephonyBilledInr: 0, sttProvider: plan.sttProvider, ...result.usage },
          await loadRates(tx),
        );
        await tx.execute(sql`update demo_calls set seconds = ${Math.round(result.durationSeconds)}, cost_inr = ${price.total} where id = ${idOf(callId)}`);
      }).catch((err: unknown) => console.error('demo.cost_not_saved', { err: (err as Error).message }));
      if (entry.result.state === 'failed') return;
      // Read after the answer to the voice service: it can take longer than that waits.
      void (async () => {
        const llm = llmConfig(env);
        await entry.making;
        const { job } = entry;
        const questions = job?.questions ?? [];
        const { summary, answers } = await extractScreeningResult({ questions, transcript: turns, language: 'en' }, llm);
        const fit = job && (await evaluateFit({ requirements: job.requirements, transcript: turns, answers: Object.fromEntries(questions.map((q) => [q.label, answers[q.id] ?? ''])) }, llm));
        entry.result = {
          state: 'ready',
          job: shown(job),
          summary,
          fit,
          answers: questions.map((q) => ({ question: q.label, answer: answers[q.id] ?? null })),
          turns: turns.map((t) => ({ role: t.role === 'user' ? 'person' : 'assistant', message: t.message, at: t.timeInCallSecs ?? null })),
        };
      })();
    },
  };
}
