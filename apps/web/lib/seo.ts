import type { Metadata } from 'next';

/**
 * The public address of the site: the origin for canonical links, the sitemap, robots.txt and
 * the share card. Production falls back to the real domain, so a missing setting never points
 * the world at localhost.
 */
export const SITE = (
  process.env.NEXT_PUBLIC_SITE_URL || (process.env.NODE_ENV === 'production' ? 'https://nexstopp.com' : 'http://localhost:3000')
).replace(/\/+$/, '');

export const SITE_NAME = 'HRVoice';

/** The picture shown when a link is shared: public/images/site/share-card.jpg, see CREDITS.md. */
export const SHARE_CARD = '/images/site/share-card.jpg';

export const OG_ALT = 'HRVoice: every candidate gets a conversation, not a questionnaire. You decide who’s next.';

/** Where the app lives. Nothing under these should be indexed or followed. */
export const PRIVATE_PATHS = [
  '/jobs',
  '/assistants',
  '/campaigns',
  '/people',
  '/contacts',
  '/calls',
  '/reports',
  '/products',
  '/settings',
  '/admin',
  '/c/',
  '/invitations',
  '/reset-password',
  '/design-system',
  '/status',
  '/api/',
  '/backend/',
] as const;

/** Metadata for a page that search engines should list: its own words, canonical address and share card. */
export function publicPage(p: { path: string; title: string; description: string }): Metadata {
  const images = [{ url: SHARE_CARD, width: 1200, height: 630, alt: OG_ALT }];
  return {
    title: { absolute: p.title },
    description: p.description,
    alternates: { canonical: p.path },
    robots: { index: true, follow: true },
    openGraph: { type: 'website', url: p.path, siteName: SITE_NAME, title: p.title, description: p.description, images },
    twitter: { card: 'summary_large_image', title: p.title, description: p.description, images: [images[0]!.url] },
  };
}
