/** The calling-number routes (apps/api/src/telephony/number-rules.controller.ts). */

import { call } from '@/lib/api';
import type { Rule } from './rules-words';

export interface CallingNumber {
  id: string;
  number: string;
  label: string;
  /** Who answers at all other times. */
  agentId: string | null;
}
export type StoredRule = Rule & { id: string; position: number };

export const listNumbers = () => call<{ numbers: CallingNumber[]; handoverAvailable: boolean }>('/backend/calling-numbers');
export const getRules = (id: string) => call<{ rules: StoredRule[]; handoverAvailable: boolean }>(`/backend/calling-numbers/${id}/rules`);
export const saveRules = (id: string, rules: Rule[]) =>
  call<{ rules: StoredRule[]; handoverAvailable: boolean }>(`/backend/calling-numbers/${id}/rules`, {
    method: 'PUT',
    body: JSON.stringify({
      rules: rules.map((r) => ({
        action: r.action,
        days: r.days,
        fromMinute: r.fromMinute,
        toMinute: r.toMinute,
        timeZone: r.timeZone,
        listId: r.listId,
        ...(r.action === 'assistant' ? { agentId: r.agentId } : { personNumber: r.personNumber }),
      })),
    }),
  });
