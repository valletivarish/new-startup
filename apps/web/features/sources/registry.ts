import { createRegistry } from '../../lib/registry';
import type { SourceCtx, SourceManifest, SourcePanel } from './contract';
import { manifests } from './manifests';

export const sources = createRegistry<SourceManifest>();
manifests.forEach((m) => sources.register(m));

/** The menu: what this person can add people with here, in order. */
export function menuSources(ctx: SourceCtx): { manifest: SourceManifest; state: 'enabled' | 'needs-setup' }[] {
  const out: { manifest: SourceManifest; state: 'enabled' | 'needs-setup' }[] = [];
  for (const manifest of sources.all()) {
    if (manifest.permission && !ctx.can(manifest.permission)) continue;
    const state = manifest.available(ctx);
    if (state !== 'hidden') out.push({ manifest, state });
  }
  return out;
}

/**
 * The short tag on a person's row, from `candidates.source`. The API stores 'manual' for anyone
 * added by hand, which is also what an empty value means.
 */
export function sourceTag(source: string | null | undefined): string {
  return sources.get(source || 'manual')?.tag ?? 'Added';
}

/** The window each option opens, loaded when it is first used. One entry per source id. */
export const sourcePanels: Record<string, SourcePanel> = {
  manual: () => import('./panels/add-person'),
  resume: () => import('./panels/add-person').then((m) => ({ default: m.AddFromResumePanel })),
  csv: () => import('./panels/import-csv'),
  link: () => import('./panels/ask-link'),
  careers_form: () => import('./panels/elsewhere').then((m) => ({ default: m.CareersPanel })),
  zoho: () => import('./panels/elsewhere').then((m) => ({ default: m.ZohoPanel })),
  api: () => import('./panels/elsewhere').then((m) => ({ default: m.ApiPanel })),
};
