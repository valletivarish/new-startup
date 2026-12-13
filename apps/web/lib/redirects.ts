import { LEGACY_SECTION } from '../app/settings/sections';

type Redirect = {
  source: string;
  destination: string;
  permanent: false;
  has?: { type: 'query'; key: string; value: string }[];
};

/**
 * What the one-time "moved" note says, by the `?moved=` value a redirect adds. The note names where
 * the person is now, so an old bookmark explains itself instead of silently landing somewhere else.
 */
export const MOVED_NOTE: Record<string, string> = {
  dashboard: 'The dashboard is now Jobs.',
  candidates: 'Candidates is now People.',
  calls: 'Calls is now People. Open a person to see their calls.',
  analytics: 'Analytics is now Reports.',
  knowledge: 'Knowledge is now Company, in Settings.',
  tools: 'Tools has moved into Jobs.',
  settings: 'Settings now has a page for each part.',
};

/** `?moved=` rides along on the redirect; Next merges it with the query the old URL had. */
const note = (key: keyof typeof MOVED_NOTE) => `moved=${key}`;
const to = (path: string, key: keyof typeof MOVED_NOTE) => `${path}?${note(key)}`;

/**
 * Old app URLs and where they live now. Temporary (307) so a later release can still change the
 * target; Next passes the query string through, so /candidates?stage=new keeps its filter.
 */
export function staticRedirects(): Redirect[] {
  return [
    { source: '/dashboard', destination: to('/jobs', 'dashboard'), permanent: false },
    { source: '/candidates', destination: to('/people', 'candidates'), permanent: false },
    // /calls is gone: a person's call history is on their own page, the live calls are on Jobs.
    {
      source: '/calls',
      has: [{ type: 'query', key: 'candidateId', value: '(?<id>.+)' }],
      destination: to('/people/:id', 'calls'),
      permanent: false,
    },
    { source: '/calls', destination: to('/people', 'calls'), permanent: false },
    { source: '/analytics', destination: to('/reports', 'analytics'), permanent: false },
    { source: '/knowledge', destination: to('/settings/documents', 'knowledge'), permanent: false },
    { source: '/tools', destination: to('/jobs', 'tools'), permanent: false },
    // Agents are platform-admin only now; anyone else lands on a normal "not found".
    { source: '/agents/:path*', destination: '/admin/agents/:path*', permanent: false },
    // The public status page is gone; status shows inside the app (Get help).
    { source: '/status', destination: '/', permanent: false },
    // /settings used to be one page with ?section= tabs. Real redirects, so they work before any
    // client code runs; other params (?invite=1, ?zoho=…) travel with the request. Next cannot drop
    // the matched ?section= itself; the Settings pages ignore it.
    ...Object.entries(LEGACY_SECTION).map(([legacy, slug]): Redirect => ({
      source: '/settings',
      has: [{ type: 'query', key: 'section', value: legacy }],
      destination: to(`/settings/${slug}`, 'settings'),
      permanent: false,
    })),
    { source: '/settings', destination: '/settings/company', permanent: false },
  ];
}
