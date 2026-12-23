/** The words Contacts uses for what the server sends as codes. Kept apart from the screens so they can be tested. */

import { formatWhen } from '@/lib/format';
import type { Contact, ContactFilter, TimelineItem } from './api';

/** "callback_wanted" gives "Call them back". The assistant's own result names are free text, so they pass through. */
export function outcomeLabel(code: string | null | undefined): string {
  if (code === 'callback_wanted') return 'Call them back';
  const text = (code ?? '').trim().replace(/_/g, ' ');
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

/** Why a call to this person would ask first, as the question the person at the screen answers once (G10). */
export function consentQuestion(reason: string): { title: string; body: string } | null {
  if (reason === 'no_consent') {
    return { title: 'Is it OK to call this person?', body: 'Say Yes only if they are your customer or applied to you, and expect this call. We note who said so, and when.' };
  }
  if (reason === 'consent_expired') {
    return { title: 'Is it still OK to call them?', body: 'The last yes is too old to use. Say Yes only if they still expect your calls.' };
  }
  return null;
}

export function consentLine(person: Pick<Contact, 'consent'>): string {
  const { state } = person.consent.service;
  return state === 'given' ? 'OK to call: Yes' : state === 'withdrawn' ? 'OK to call: Asked us to stop' : 'OK to call: Not asked yet';
}

/** What the assistant's words use and this person has no value for, said before the call. Null when nothing is missing. */
export function missingLine(person: Pick<Contact, 'name' | 'fields'>, usesFields: readonly string[] | undefined): string | null {
  const missing = (usesFields ?? []).filter((k) => [undefined, null, ''].includes(person.fields[k] as never) || (typeof person.fields[k] === 'string' && !(person.fields[k] as string).trim()));
  if (!missing.length) return null;
  return `We don’t have ${missing.map((k) => k.replace(/_/g, ' ')).join(' or ')} for ${person.name || 'this person'}, so the call won’t mention ${missing.length === 1 ? 'it' : 'them'}. Add ${missing.length === 1 ? 'it' : 'them'} with Change details.`;
}

const SOURCE: Record<string, string> = {
  asked_on_call: 'Asked on a call',
  added_by_team: 'Added by your team',
  import: 'Uploaded in a file',
  api: 'Added from your system',
};

/** One line for a timeline entry: what happened, in plain words. */
export function timelineText(item: TimelineItem): string {
  switch (item.type) {
    case 'call': {
      const way = item.direction === 'incoming' ? 'Call from them' : 'Call to them';
      const who = item.assistantName ?? item.jobTitle;
      return [item.practice ? `Practice call` : way, who].filter(Boolean).join(' · ');
    }
    case 'consent': {
      const what = item.purpose === 'promotional' ? 'promotional calls' : 'calls';
      return item.granted ? `Said yes to ${what}` : `Asked us to stop ${what === 'calls' ? 'calling' : what}`;
    }
    case 'do_not_call':
      return `On your do-not-call list. ${SOURCE[item.source] ?? 'Added'}`;
    case 'call_request':
      // A queued call waits for the next time calls may go out; say when, not just that it is lined up.
      if (item.reason === 'held') return 'Call waiting for calling hours';
      if (item.status === 'skipped') return `Call not placed${item.reason ? ` · ${outcomeLabel(item.reason)}` : ''}`;
      return item.notBefore ? `Call lined up for ${formatWhen(item.notBefore)}` : 'Call lined up';
    case 'do_not_call_removed':
      return `Taken off your do-not-call list${item.byName ? ` by ${item.byName}` : ''}`;
    case 'list_added':
      return `Added to the list ${item.listName}`;
  }
}

/** The filters in effect, as short chips: "Tag: hot". */
export function filterChips(filter: ContactFilter, names: { list?: string; fields?: Record<string, string> }): string[] {
  const chips: string[] = [];
  if (filter.q) chips.push(`Search: ${filter.q}`);
  if (filter.tag) chips.push(`Tag: ${filter.tag}`);
  if (filter.listId) chips.push(`List: ${names.list ?? 'a list'}`);
  for (const [key, value] of Object.entries(filter.fields ?? {})) chips.push(`${names.fields?.[key] ?? key}: ${value}`);
  if (filter.outcome) chips.push(`Last result: ${outcomeLabel(filter.outcome)}`);
  if (filter.consent) chips.push(filter.consent === 'given' ? 'OK to call: Yes' : filter.consent === 'withdrawn' ? 'OK to call: Asked us to stop' : 'OK to call: Not asked yet');
  if (filter.blocked !== undefined) chips.push(filter.blocked ? 'On do-not-call list' : 'Not on do-not-call list');
  return chips;
}

/** A number as shown: the server already masks it for people who may not see numbers. */
export function phoneText(person: Pick<Contact, 'phone' | 'phoneMasked'>, format: (p: string) => string): string {
  return person.phoneMasked ? person.phone : format(person.phone);
}

/** True when nothing narrows the list. */
export const isUnfiltered = (f: ContactFilter): boolean => filterChips(f, {}).length === 0;

/** Why a person's number is not callable: the sample never phones anyone; anything else is a number from outside India. */
export const cantCallLabel = (c: { phoneNote: string | null }): string => (c.phoneNote?.startsWith('A sample') ? 'Sample, never called' : 'Not an Indian number');
