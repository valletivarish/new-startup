/**
 * Practising an assistant before it calls anyone (01 C19, C20; 06 O2; main BRD ruling 4).
 *
 *   status  what is left to practise by voice: the free minutes (10 a workspace, ever), then the workspace's own minutes.
 *   chat    typing to the draft. The same compiled plan as a call and the same model client, but no call is made, no minutes
 *           are used and nothing is stored: the browser sends the conversation each time and only a daily count is kept.
 */

import { sql, withTenantContext, type Database } from '@platform/db';

import { AgentConfiguration } from '../agents/configuration.js';
import { getStartingPoint } from '../agents/starting-points.js';
import type { Env } from '../config.js';
import type { CallActor } from '../contacts/types.js';
import type { CreditsService } from '../credits/credits.service.js';
import { ApiError } from '../errors.js';
import { DATA_RULE, oneLine, untrustedBlock } from '../hiring/guardrails.js';
import { jsonWithRetry } from '../hiring/screening-extract.js';
import { COMPANY_DOCS_PROMPT_MAX, JOB_DOCS_PROMPT_MAX, loadPromptKnowledge } from '../knowledge/prompt-knowledge.js';
import { assistantSourceIds } from '../knowledge/sources-for.js';
import type { Llm } from '../llm/llm.js';
import { llmConfig, llmFor } from '../llm/registry.js';
import { compilePlan } from './compile-plan.js';

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

/** A typed chat ends here. */
export const CHAT_MAX_MESSAGES = 30;
/** Model replies a workspace may ask for in an India day. Typing costs us a model request, so it is not unlimited. */
export const CHAT_REPLIES_PER_DAY = 300;
const MESSAGE_MAX_CHARS = 1000;

export interface PracticeStatus {
  freeSecondsLeft: number;
  paidSecondsLeft: number;
  canPractise: boolean;
  /** Why not, in the words the button shows; null when practice can start. */
  reason: string | null;
}

export type ChatMessage = { role: 'person' | 'assistant'; text: string };

export interface Practice {
  status(actor: CallActor, agentId: string): Promise<PracticeStatus>;
  chat(actor: CallActor, agentId: string, messages: readonly ChatMessage[]): Promise<{ reply: string; ended: boolean }>;
}

export interface PracticeDeps {
  database: Database;
  env: Env;
  credits: Pick<CreditsService, 'practiceLeft'>;
  /** The model client; tests pass their own. */
  llm?: Llm;
  now?: () => Date;
}

const REPLY_SCHEMA = {
  type: 'OBJECT',
  properties: { reply: { type: 'STRING' }, ended: { type: 'BOOLEAN' } },
  required: ['reply', 'ended'],
};

export function createPractice(deps: PracticeDeps): Practice {
  const { database, env } = deps;
  const now = deps.now ?? (() => new Date());
  const tenant = <T>(a: CallActor, fn: (tx: Tx) => Promise<T>) =>
    withTenantContext(database.db, { organizationId: a.organizationId, userId: a.userId }, fn);

  async function agentExists(tx: Tx, actor: CallActor, agentId: string) {
    const rows = await tx.execute(sql`select 1 from agents where id = ${agentId} and organization_id = ${actor.organizationId}`);
    if (rows.length === 0) throw ApiError.notFound('Assistant');
  }

  /** The draft if there is one (that is what is being tried), else the published version. */
  async function loadPlan(actor: CallActor, agentId: string) {
    const loaded = await tenant(actor, async (tx) => {
      const agents = await tx.execute<{ current_version_id: string | null; company: string }>(sql`
        select a.current_version_id, o.name as company
        from agents a join organizations o on o.id = a.organization_id
        where a.id = ${agentId} and a.organization_id = ${actor.organizationId}`);
      const agent = agents[0];
      if (!agent) throw ApiError.notFound('Assistant');
      const versions = await tx.execute<{ configuration: unknown }>(sql`
        select configuration from agent_versions
        where agent_id = ${agentId} and organization_id = ${actor.organizationId}
          and (status = 'draft' or id = ${agent.current_version_id})
        order by (status = 'draft') desc limit 1`);
      if (!versions[0]) throw ApiError.conflict('This assistant has no settings to try yet.');
      const parsed = AgentConfiguration.safeParse(versions[0].configuration);
      if (!parsed.success) throw ApiError.conflict('This assistant\'s settings are not complete. Open it and save it again.');
      // The company information a call would use, in the assistant's order (I7): the same list a call gets.
      const sourceIds = await assistantSourceIds(tx, actor.organizationId, agentId, parsed.data.knowledge.map((k) => k.knowledgeSourceId));
      const documents = await loadPromptKnowledge(tx, actor.organizationId, sourceIds, Math.max(COMPANY_DOCS_PROMPT_MAX, JOB_DOCS_PROMPT_MAX), 'company', undefined, true);
      return { config: parsed.data, company: agent.company.trim(), documents: documents.content };
    });
    // Nobody is behind a practice, so the starting point's sample values fill the fields its words use ("on Friday at 4 pm").
    const sample = Object.fromEntries((getStartingPoint(loaded.config.startingPoint ?? '')?.contactFields ?? []).map((f) => [f.key, f.sample]));
    const contact = Object.keys(sample).length ? { name: '', language: null, fields: sample } : null;
    return compilePlan({ config: loaded.config, contact, company: loaded.company, documents: loaded.documents });
  }

  /** The India day a reply is counted on. */
  const dayOf = () => new Date(now().getTime() + 330 * 60_000).toISOString().slice(0, 10);

  /** One more reply for today, unless the day's replies are used up. Returns false at the cap. */
  async function takeReply(actor: CallActor): Promise<boolean> {
    const rows = await tenant(actor, (tx) =>
      tx.execute(sql`
        insert into practice_chat_days (organization_id, day, replies)
        values (${actor.organizationId}, ${dayOf()}::date, 1)
        on conflict (organization_id, day) do update set replies = practice_chat_days.replies + 1
        where practice_chat_days.replies < ${CHAT_REPLIES_PER_DAY}
        returning replies`),
    );
    return rows.length > 0;
  }

  const giveBack = (actor: CallActor) =>
    tenant(actor, (tx) =>
      tx.execute(sql`
        update practice_chat_days set replies = greatest(replies - 1, 0)
        where organization_id = ${actor.organizationId} and day = ${dayOf()}::date`),
    ).catch(() => undefined);

  return {
    async status(actor, agentId) {
      const left = await tenant(actor, async (tx) => {
        await agentExists(tx, actor, agentId);
        return deps.credits.practiceLeft(tx, actor.organizationId);
      });
      const canPractise = left.freeSeconds + left.paidSeconds > 0;
      return {
        freeSecondsLeft: left.freeSeconds,
        paidSecondsLeft: left.paidSeconds,
        canPractise,
        reason: canPractise
          ? null
          : 'You have used your 10 free practice minutes. Add minutes to keep practising by voice. Typing still works.',
      };
    },

    async chat(actor, agentId, messages) {
      if (messages.length > CHAT_MAX_MESSAGES) {
        throw ApiError.validation([{ field: 'messages', message: `A chat is ${CHAT_MAX_MESSAGES} messages at most. Start a new chat to keep trying it.` }]);
      }
      const plan = await loadPlan(actor, agentId);
      // The opening line is the plan's own: nothing to ask the model, and nothing counted.
      if (messages.length === 0) return { reply: plan.firstMessage, ended: false };
      if (messages[messages.length - 1]!.role !== 'person') {
        throw ApiError.validation([{ field: 'messages', message: 'Write something to the assistant first.' }]);
      }
      const llm = deps.llm ?? llmFor(llmConfig(env));
      if (!llm.configured()) throw new ApiError('service_unavailable', 'Typing to the assistant is not working at the moment. Try again in about ten minutes, or hear a practice call instead.');
      if (!(await takeReply(actor))) {
        throw new ApiError('rate_limited', 'You have used today\'s typed practice. It starts again tomorrow, or you can practise by voice.');
      }

      const lines = messages.map((m) => `${m.role === 'person' ? 'Person' : 'Assistant'}: ${oneLine(m.text).slice(0, MESSAGE_MAX_CHARS)}`);
      const prompt = [
        plan.prompt,
        '',
        'This is a typed chat where the company tries you out before any real call. Behave exactly as you would on the call, but in writing.',
        'Reply as the assistant with only what you would say next, in the language of the conversation, in one to three short sentences. Set "ended" to true only when you have said your goodbye and the conversation is over.',
        DATA_RULE,
        '',
        // The assistant's own opening is the plan's first message (unless the browser sent it back), then what has been typed since.
        untrustedBlock('conversation so far', [...(messages[0]!.role === 'assistant' ? [] : [`Assistant: ${oneLine(plan.firstMessage)}`]), ...lines].join('\n'), 30_000),
      ].join('\n');
      try {
        const out = await jsonWithRetry(llm, { prompt, temperature: 0.6, maxOutputTokens: 400, schema: REPLY_SCHEMA, timeoutMs: 25_000 });
        const reply = typeof out['reply'] === 'string' ? out['reply'].trim() : '';
        if (!reply) throw new Error('empty reply');
        return { reply: reply.slice(0, 1000), ended: out['ended'] === true };
      } catch {
        await giveBack(actor);
        throw new ApiError('service_unavailable', 'The assistant could not answer just now. Try again shortly.');
      }
    },
  };
}
