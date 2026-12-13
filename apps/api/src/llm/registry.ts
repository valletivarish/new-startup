/**
 * Which vendor answers model requests. Add a vendor by writing its adapter
 * (implements Llm) and one line here; set LLM_PROVIDER to switch.
 */

import type { Env } from '../config.js';
import { GeminiLlm } from '../providers/gemini/gemini-llm.js';
import type { Llm, LlmConfig } from './llm.js';

const REGISTRY: Record<string, (config: LlmConfig) => Llm> = {
  gemini: (config) => new GeminiLlm(config),
};

export function llmFor(config: LlmConfig): Llm {
  const id = config.provider?.trim() || 'gemini';
  const make = REGISTRY[id];
  if (!make) throw new Error(`Unknown LLM_PROVIDER "${id}"; known: ${Object.keys(REGISTRY).join(', ')}.`);
  return make(config);
}

/** The deployment's model settings, for callers that build their own client. */
export function llmConfig(env: Env): LlmConfig {
  return { provider: env.LLM_PROVIDER, apiKey: env.GEMINI_API_KEY, baseUrl: env.GEMINI_BASE_URL, model: env.GEMINI_MODEL };
}
