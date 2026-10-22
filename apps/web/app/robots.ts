import type { MetadataRoute } from 'next';
import { PRIVATE_PATHS, SITE } from '../lib/seo';

export default function robots(): MetadataRoute.Robots {
  return {
    // The app's screens and one-time links are for the people they belong to, not for search.
    rules: { userAgent: '*', allow: '/', disallow: [...PRIVATE_PATHS] },
    sitemap: `${SITE}/sitemap.xml`,
    host: SITE,
  };
}
