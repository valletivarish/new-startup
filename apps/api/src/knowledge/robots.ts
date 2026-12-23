/**
 * robots.txt, read the way crawlers agree to (RFC 9309): the group for our name wins over the "*" group, the longest
 * matching rule wins, and Allow beats Disallow when they match equally. `*` and a closing `$` work inside a rule.
 * ponytail: Crawl-delay and Sitemap lines are ignored; pages are read one after another, which is gentle enough for 50.
 */

/** The name the import calls itself in robots.txt. */
export const ROBOTS_AGENT = 'hrvoicebot';

interface Rule {
  allow: boolean;
  pattern: string;
}

function rulesFor(txt: string): Rule[] {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let current: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((key === 'allow' || key === 'disallow') && current) {
      lastWasAgent = false;
      // An empty Disallow allows everything: it adds no rule.
      if (value) current.rules.push({ allow: key === 'allow', pattern: value });
    } else {
      lastWasAgent = false;
    }
  }
  const named = groups.filter((g) => g.agents.some((a) => a.split('/')[0] === ROBOTS_AGENT));
  const chosen = named.length > 0 ? named : groups.filter((g) => g.agents.includes('*'));
  return chosen.flatMap((g) => g.rules);
}

/** A robots.txt pattern ("*" any text, a final "$" the end) against a path, without a regular expression a site could make slow. */
function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split('*');
  if (!path.startsWith(parts[0]!)) return false;
  let at = parts[0]!.length;
  if (parts.length === 1) return !anchored || at === path.length;
  for (const part of parts.slice(1, -1)) {
    const i = path.indexOf(part, at);
    if (i < 0) return false;
    at = i + part.length;
  }
  const last = parts[parts.length - 1]!;
  return anchored ? path.length - last.length >= at && path.endsWith(last) : path.indexOf(last, at) >= 0;
}

/** `/%70rivate` is `/private`: escapes of plain characters are undone (and the rest written alike) before a path and a rule are compared. */
const plain = (s: string) =>
  s.replace(/%([0-9a-f]{2})/gi, (m, h: string) => {
    const c = String.fromCharCode(parseInt(h, 16));
    return /[A-Za-z0-9\-._~]/.test(c) ? c : m.toUpperCase();
  });

/** Whether robots.txt lets a page at `pathAndQuery` (like "/about?x=1") be read. */
export function robotsAllows(txt: string, pathAndQuery: string): boolean {
  let best: Rule | null = null;
  const path = plain(pathAndQuery);
  for (const rule of rulesFor(txt)) {
    if (!matches(plain(rule.pattern), path)) continue;
    if (!best || rule.pattern.length > best.pattern.length || (rule.pattern.length === best.pattern.length && rule.allow)) best = rule;
  }
  return best?.allow ?? true;
}
