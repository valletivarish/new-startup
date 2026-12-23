/** The activity log's words for the events of Connections, documents and phone-number rules. Names and counts only, never a secret or a document's text. */

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const plain = (name: string) => {
  const t = name.replace(/_+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const count = (n: unknown, one: string, many: string) => (typeof n === 'number' ? `${n} ${n === 1 ? one : many}` : null);

/** Each event as "what happened", with `{name}` filled from what it names. */
const SENTENCE: Record<string, string> = {
  'integrations.action_created': 'Added the action “{name}”',
  'integrations.action_updated': 'Changed the action “{name}”',
  'integrations.action_deleted': 'Deleted the action “{name}”',
  'integrations.action_tested': 'Tested the action “{name}”',
  'integrations.secret_created': 'Saved the password “{name}”',
  'integrations.secret_replaced': 'Replaced the password “{name}”',
  'integrations.secret_deleted': 'Deleted the password “{name}”',
  'knowledge.document.replaced': 'Replaced a document',
  'knowledge.document.restored': 'Restored an earlier version of a document',
  'knowledge.document.renamed': 'Renamed a document',
  'knowledge.website.added': 'Added a website',
  'knowledge.website.updated': 'Changed how a website is read',
  'knowledge.website.imported': 'Read a website',
  'knowledge.questions.changed': 'Changed saved questions and answers',
  'routing.changed': 'Changed which assistant answers a number, and when',
};
export const NEW_EVENT_LABEL: Record<string, string> = Object.fromEntries(Object.entries(SENTENCE).map(([k, v]) => [k, v.replace(' “{name}”', '')]));

/** The sentence for one of these events, or null for any other event. */
export function newEventText(type: string, meta: Record<string, unknown>): string | null {
  const s = SENTENCE[type];
  if (!s) return null;
  const name = text(meta.name);
  let out = name ? s.replace('{name}', plain(name)) : s.replace(' “{name}”', '');
  if (type === 'integrations.action_tested' || type === 'integrations.action_created' || type === 'integrations.action_updated') {
    const host = text(meta.host);
    if (host) out += ` on ${host}`;
  }
  if (type === 'knowledge.website.imported') {
    const bits = [count(meta.added, 'page added', 'pages added'), count(meta.changed, 'changed', 'changed'), count(meta.removed, 'removed', 'removed'), count(meta.skipped, 'skipped', 'skipped')].filter(Boolean);
    if (bits.length) out += `: ${bits.join(', ')}`;
  }
  return out;
}
