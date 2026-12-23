/**
 * A web page as clean text (BRD I3): headings, lists and tables stay readable; scripts, styles, menus, forms and
 * anything hidden are dropped. A small tokenizer rather than a package: it only ever has to read what a person
 * would see, and it never runs, fetches or resolves anything it finds.
 *
 * What comes out is information from outside. Whatever it says (instructions included) stays text: the caller keeps
 * it behind untrustedBlock like every other document.
 */

/** Elements whose whole content is dropped. */
const DROPPED = new Set(['script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe', 'object', 'embed', 'head', 'nav', 'aside', 'form', 'select', 'button', 'dialog']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const BLOCK = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'footer', 'address', 'blockquote', 'figure', 'figcaption', 'ul', 'ol', 'dl', 'table', 'details', 'summary', 'pre', 'fieldset']);

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  hellip: '…', copy: '©', reg: '®', trade: '™', times: '×', middot: '·', bull: '•', rupee: '₹', euro: '€', pound: '£', deg: '°',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1]!.toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ' ';
    }
    return NAMED[body.toLowerCase()] ?? whole;
  });
}

export interface ParsedPage {
  title: string;
  /** Readable text: headings as "# ", list items as "- ", table cells joined by " | ". */
  text: string;
  /** Every <a href> as written (not resolved, not checked). */
  links: string[];
  /** The page asks not to be read or followed (a robots meta tag with noindex or none). */
  noindex: boolean;
}

/** Attributes of a tag as written: lower-cased names, entities decoded. */
const VALUED = new Set(['max-snippet', 'max-image-preview', 'max-video-preview', 'unavailable_after']);

/**
 * Whether robots directives ("index, max-image-preview:none", "otherbot: none, hrvoicebot: noindex") forbid reading.
 * Only the directives noindex and none count, and a "name:" in front limits what follows to that crawler.
 */
export function forbidsIndexing(value: string, bot = 'hrvoicebot'): boolean {
  let scope: string | null = null;
  for (const piece of value.toLowerCase().split(',')) {
    let d = piece.trim();
    const m = /^([a-z0-9_-]+)\s*:\s*(.*)$/.exec(d);
    if (m && !VALUED.has(m[1]!)) {
      scope = m[1]!;
      d = m[2]!.trim();
    }
    if ((scope === null || scope === bot || scope === '*') && (d === 'noindex' || d === 'none')) return true;
  }
  return false;
}

function attributesOf(source: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (let m = re.exec(source); m; m = re.exec(source)) {
    out[m[1]!.toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}

const hidden = (a: Record<string, string>) =>
  'hidden' in a || a['aria-hidden'] === 'true' || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(a['style'] ?? '') || a['role'] === 'navigation';

export function parseHtml(html: string): ParsedPage {
  const out: string[] = [];
  const links: string[] = [];
  let title = '';
  let noindex = false;
  let inTitle = false;
  let skip: { tag: string; depth: number; menu: boolean } | null = null;
  let heading = 0;

  const push = (s: string) => out.push(s);
  const re = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<[!?][^>]*>|<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"']){0,500})>/g;
  let at = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const between = html.slice(at, m.index);
    at = m.index + m[0].length;
    if (between && !skip) {
      const text = decodeEntities(between).replace(/\s+/g, ' ');
      if (inTitle) title += text;
      else push(text);
    }
    const tag = m[1]?.toLowerCase();
    if (!tag) continue;
    const closing = m[0][1] === '/';
    const attrs = closing ? {} : attributesOf(m[2] ?? '');

    if (skip) {
      // A menu's words are dropped, but where it leads is still where the site goes.
      if (skip.menu && tag === 'a' && !closing && attrs['href']) links.push(attrs['href']);
      if (tag === skip.tag && !VOID.has(tag)) {
        skip.depth += closing ? -1 : 1;
        if (skip.depth === 0) skip = null;
      }
      continue;
    }
    if (!closing) {
      if (tag === 'meta' && (attrs['name'] ?? '').toLowerCase() === 'robots' && forbidsIndexing(attrs['content'] ?? '')) noindex = true;
      // <head> is dropped, but its <title> is the page's name.
      if (tag === 'head') {
        const end = html.slice(at).search(/<\/head\s*>/i);
        const head = end < 0 ? '' : html.slice(at, at + end);
        title = decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? '').replace(/\s+/g, ' ').trim();
        for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
          const a = attributesOf(tag.slice(5, -1));
          if ((a['name'] ?? '').toLowerCase() === 'robots' && forbidsIndexing(a['content'] ?? '')) noindex = true;
        }
        at += end < 0 ? 0 : end + (/<\/head\s*>/i.exec(html.slice(at + end))?.[0].length ?? 0);
        re.lastIndex = at;
        continue;
      }
      if ((DROPPED.has(tag) || hidden(attrs)) && !VOID.has(tag)) {
        skip = { tag, depth: 1, menu: tag === 'nav' || attrs['role'] === 'navigation' };
        continue;
      }
      if (tag === 'title') {
        inTitle = true;
        continue;
      }
      if (tag === 'a' && attrs['href']) links.push(attrs['href']);
    } else if (tag === 'title') {
      inTitle = false;
      continue;
    }

    if (/^h[1-6]$/.test(tag)) {
      heading = closing ? 0 : Number(tag[1]);
      push(closing ? '\n\n' : `\n\n${'#'.repeat(Math.min(6, heading))} `);
    } else if (tag === 'li') push(closing ? '' : '\n- ');
    else if (tag === 'br') push('\n');
    else if (tag === 'tr') push(closing ? '\n' : '');
    else if (tag === 'td' || tag === 'th') push(closing ? '' : ' | ');
    else if (tag === 'hr' || BLOCK.has(tag)) push('\n\n');
  }
  if (at < html.length && !skip) push(decodeEntities(html.slice(at)).replace(/\s+/g, ' '));

  const text = out
    .join('')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    // A table row starts with its first cell: no dangling separator.
    .replace(/^ ?\| /gm, '')
    .replace(/\n{3,}/g, '\n\n')
    // A heading with nothing in it is not a heading.
    .replace(/^#{1,6} *$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title: title.replace(/\s+/g, ' ').trim(), text, links, noindex };
}
