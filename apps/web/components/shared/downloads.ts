/** Words and rules for downloads (apps/api/src/exports). The server decides in the end; this only hides what it would refuse. */

import { formatWhen, INDIA_TIME } from '@/lib/format';

export type ExportKind = 'contacts' | 'calls' | 'campaign';

/** What POST /exports takes: people by ids, a list or a search; calls by the Calls filter; a campaign's attempts. */
export type ExportRequest =
  | {
      kind: ExportKind;
      ids?: string[];
      listId?: string;
      filter?: Record<string, unknown>;
      campaignId?: string;
    }
  /** A file the server gives straight away (a report, one person's data). */
  | { href: string; fileName: string };

/** The rights an export of each kind needs (exports.service.ts PERMISSIONS, and the route's export right). */
const NEEDS: Record<ExportKind, string[]> = {
  contacts: ['contacts.export', 'contacts.read'],
  calls: ['candidates.export', 'calls.read'],
  campaign: ['contacts.export', 'calls.read', 'campaigns.read'],
};

export const mayExport = (kind: ExportKind, can: (permission: string) => boolean): boolean => NEEDS[kind].every(can);

export const rowsText = (n: number): string => `${n.toLocaleString('en-IN')} ${n === 1 ? 'row' : 'rows'}`;

/** "until 24 Dec, 3:20 pm, India time": when a prepared file goes. */
export const untilText = (expiresAt: string): string => {
  const at = formatWhen(expiresAt, new Date(), INDIA_TIME);
  return at ? `until ${at}` : '';
};

/** The line under the button once a file is ready. */
export const readyText = (rows: number | null, expiresAt: string): string =>
  [rows === null ? 'Your file is ready' : `Your file has ${rowsText(rows)}`, untilText(expiresAt) ? `You can save it again ${untilText(expiresAt)}` : ''].filter(Boolean).join('. ') + '.';
