import type { JobReadiness } from '../../lib/api';

export interface CallBlock {
  text: string;
  action?: { label: string; href: string };
}

/**
 * Why a phone call can't go out now, from the server's own answers and in its words: the first
 * unfinished step that blocks calls (GET /jobs/:id/readiness), else the dial's refusal for this
 * person (GET .../call-check: hours, limits, the sample job). null while nothing blocks, or while
 * neither answer has arrived, so no button claims either way.
 */
export function callBlock(
  readiness: JobReadiness | undefined,
  refusal: string | null | undefined,
  jobPublicId: string,
): CallBlock | null {
  const step = readiness?.steps.find((s) => !s.done && s.blocks !== null);
  if (step) {
    return {
      text: step.detail ?? `${step.title} isn’t finished yet.`,
      ...(step.action ? { action: { label: step.action.label, href: step.action.href.replace('{job}', jobPublicId) } } : {}),
    };
  }
  return refusal ? { text: refusal } : null;
}
