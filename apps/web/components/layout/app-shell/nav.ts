import { AudioLines, Bot, BriefcaseBusiness, ChartColumn, ContactRound, Inbox, IndianRupee, LayoutGrid, Megaphone, Phone, PhoneCall, Settings, UsersRound, type LucideIcon } from 'lucide-react';
import { productHome, productOfPath } from '../../../lib/products';
// Relative, so this stays importable under vitest (no @ alias there).
import type { UseCaseDefinition } from '../../../lib/use-case-definitions';
import type { Goal } from '../../home/first-goal';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown only to people who hold this permission in the active workspace. */
  permission?: string;
  /** Left off the phone's tab bar (more tabs at 390 px cut the labels); a phone reaches it under "More". Also in the sidebar and search. */
  desktopOnly?: boolean;
  /** A small name drawn once above the first item of each group in the sidebar. */
  group?: string;
}

/** The four places a person works from. Platform-owner pages live in the account menu (adminLinks). */
export function buildNav(labels: UseCaseDefinition['labels'], product = productOfPath('/'), goal?: Goal | null): { main: NavItem[] } {
  // A product that isn't built yet has only its own page; Settings is the company's, shared by all.
  if (!product.ready) {
    return {
      main: [
        { href: productHome(product), label: 'Home', icon: LayoutGrid },
        { href: '/settings', label: 'Settings', icon: Settings },
      ],
    };
  }
  const hiring: NavItem[] = [
    { href: '/jobs', label: labels.workItem.many, icon: BriefcaseBusiness, group: 'Hiring' },
    { href: '/people', label: labels.contact.many, icon: UsersRound, permission: 'candidates.read', group: 'Hiring' },
  ];
  const calls: NavItem[] = [
    { href: '/assistants', label: 'Assistants', icon: Bot, permission: 'agents.read', group: 'Calls' },
    { href: '/campaigns', label: 'Campaigns', icon: Megaphone, permission: 'campaigns.read', desktopOnly: true, group: 'Calls' },
    { href: '/contacts', label: 'Contacts', icon: ContactRound, permission: 'contacts.read', desktopOnly: true, group: 'Calls' },
    { href: '/calls', label: 'Calls', icon: PhoneCall, permission: 'calls.read', group: 'Calls' },
  ];
  const rest: NavItem[] = [
    { href: '/reports', label: 'Reports', icon: ChartColumn, permission: 'analytics.read', desktopOnly: true, group: '' },
    { href: '/settings', label: 'Settings', icon: Settings, group: '' },
  ];
  // Someone who came to call customers or answer a phone sees those first; Jobs and Candidates wait under More on a phone.
  if (goal === 'customers' || goal === 'phone') {
    return {
      main: [
        ...calls.map((i) => ({ ...i, desktopOnly: false })),
        ...hiring.map((i) => ({ ...i, desktopOnly: true })),
        ...rest,
      ],
    };
  }
  return { main: [...hiring, ...calls, ...rest] };
}

export const adminLinks: NavItem[] = [
  { href: '/admin/costs', label: 'Costs', icon: IndianRupee, permission: 'platform.admin' },
  { href: '/admin/support', label: 'Support inbox', icon: Inbox, permission: 'platform.admin' },
  { href: '/admin/agents', label: 'Agents', icon: AudioLines, permission: 'platform.admin' },
  { href: '/admin/numbers', label: 'Calling numbers', icon: Phone, permission: 'platform.admin' },
];

/**
 * The items this person may see. `permissions` undefined means not known yet: gated items come
 * back `pending` and are drawn as placeholders, so the list never jumps. null means no workspace.
 */
export function gate<T extends { permission?: string }>(
  items: readonly T[],
  permissions: readonly string[] | null | undefined,
): (T & { pending: boolean })[] {
  return items.flatMap<T & { pending: boolean }>((item) => {
    if (!item.permission) return [{ ...item, pending: false }];
    if (permissions === undefined) return [{ ...item, pending: true }];
    return permissions?.includes(item.permission) ? [{ ...item, pending: false }] : [];
  });
}

/** The top-level routes drawn inside the app frame (sidebar and header). Everything else is the website or sign-in. */
const APP_ROOTS = new Set(['jobs', 'assistants', 'campaigns', 'people', 'contacts', 'reports', 'calls', 'settings', 'agents', 'admin', 'products']);
export const isAppPath = (pathname: string): boolean => APP_ROOTS.has(pathname.split('/')[1] ?? '');

/**
 * What the header says on routes whose heading doesn't depend on loaded data, so the server's HTML
 * already has it. The page can still pass its own (AppShell title, breadcrumb), which wins; these
 * must match what those pages pass, or the header would change after hydration.
 */
export function routeHeader(pathname: string): { title?: string; breadcrumb?: { label: string; href?: string }[] } {
  if (pathname === '/admin/costs') return { title: 'Costs' };
  if (pathname === '/admin/support') return { title: 'Support inbox' };
  if (pathname === '/admin/agents') return { title: 'Agents' };
  if (pathname === '/admin/numbers') return { title: 'Calling numbers' };
  if (pathname === '/admin/agents/new') return { breadcrumb: [{ label: 'Agents', href: '/admin/agents' }, { label: 'Set up an agent' }] };
  return {};
}

/** Active on its own page and every page under it: Jobs is active on /jobs/abc/candidates. */
export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
