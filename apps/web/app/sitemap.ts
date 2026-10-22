import type { MetadataRoute } from 'next';
import { POLICY_READY } from '../components/site/legal/ready';
import { SITE } from '../lib/seo';

export default function sitemap(): MetadataRoute.Sitemap {
  const pages = [{ url: `${SITE}/` }, { url: `${SITE}/developers` }, { url: `${SITE}/login` }];
  // The legal pages are listed only once they are published.
  return POLICY_READY ? [...pages, { url: `${SITE}/privacy` }, { url: `${SITE}/terms` }] : pages;
}
