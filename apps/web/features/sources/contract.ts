import type { ComponentType } from 'react';
import type { Keyed } from '@/lib/registry';

/** What a source may look at to decide whether it shows. */
export interface SourceCtx {
  can(permission: string): boolean;
  zohoConnected: boolean;
}

export interface SourceManifest extends Keyed {
  group: 'enter' | 'import' | 'connect' | 'share';
  /** Folded under "More ways" in the menu: the ways that need a programmer or another system. */
  more?: boolean;
  /** The menu option: what HR will do. */
  label: string;
  /** One line under the label. */
  description: string;
  /** Short tag on a person's row. `id` is the value stored in candidates.source when one exists. */
  tag: string;
  permission?: string;
  available(ctx: SourceCtx): 'enabled' | 'needs-setup' | 'hidden';
}

export interface PanelProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** The job's internal id (API calls) and its public id (links in the app). */
  jobId: string;
  jobPublicId: string;
  jobTitle: string;
  /** After people were added: refresh the list. */
  onDone(): void;
}

export type SourcePanel = () => Promise<{ default: ComponentType<PanelProps> }>;
