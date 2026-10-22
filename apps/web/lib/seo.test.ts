import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import robots from '../app/robots';
import sitemap from '../app/sitemap';
import { PRIVATE_PATHS, publicPage } from './seo';

const APP = path.join(__dirname, '..', 'app');
// Folders under app/ that are routes with a page, other than the public site.
const PUBLIC_ROUTES = new Set(['developers', 'login', 'privacy', 'terms']);
const NOT_ROUTES = new Set(['api', 'fonts']);

describe('search visibility', () => {
  it('lists every app screen in robots.txt, so none is crawled', () => {
    const disallow = (robots().rules as { disallow: string[] }).disallow;
    const folders = readdirSync(APP).filter((f) => statSync(path.join(APP, f)).isDirectory() && !NOT_ROUTES.has(f));
    for (const folder of folders) {
      if (PUBLIC_ROUTES.has(folder)) continue;
      expect(disallow.some((d) => d.replace(/\/$/, '') === `/${folder}`), `/${folder} is not disallowed`).toBe(true);
    }
    expect(PRIVATE_PATHS).toContain('/status');
  });

  it('puts only public pages in the sitemap', () => {
    const urls = sitemap().map((s) => new URL(s.url).pathname);
    expect(urls).toEqual(expect.arrayContaining(['/', '/developers', '/login']));
    for (const p of PRIVATE_PATHS) expect(urls.some((u) => u.startsWith(p.replace(/\/$/, '')))).toBe(false);
  });

  it('gives a public page its own canonical, share card and permission to be listed', () => {
    const m = publicPage({ path: '/developers', title: 'Developers | HRVoice', description: 'The API.' });
    expect(m.alternates?.canonical).toBe('/developers');
    expect(m.robots).toEqual({ index: true, follow: true });
    expect(m.twitter).toMatchObject({ card: 'summary_large_image' });
    expect(JSON.stringify(m.openGraph)).toContain('/images/site/share-card.jpg');
  });
});
