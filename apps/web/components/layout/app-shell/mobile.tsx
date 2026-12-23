'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { Ellipsis, Search, type LucideIcon } from 'lucide-react';
import { ProductSwitcher } from './product-switcher';
import type { Me } from '@/lib/api';
import { cn } from '@/lib/utils';
import { IconButton } from '@/components/ui/icon-button';
import { openCommandMenu } from '@/components/layout/CommandMenu';
import { HelpButton } from '@/components/support/help-panel';
import { UserMenu } from './account';
import { gate, isActive, type NavItem } from './nav';
import { MENU, PLACEHOLDER } from './parts';

/**
 * Phones: the wordmark, search and the account menu, on the ground above the canvas. The page's
 * own h1 and the active tab say where you are, so no title repeats them here.
 */
export function MobileTopBar({
  profile,
  actions,
  failed,
}: {
  profile: Me | null;
  actions?: ReactNode;
  failed?: { retry: () => void };
}) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-1 pl-3 pr-2 md:hidden">
      <span className="mr-auto"><ProductSwitcher /></span>
      {actions}
      <IconButton label="Search" onClick={() => openCommandMenu()}>
        <Search strokeWidth={1.5} />
      </IconButton>
      {!profile ? (
        failed ? null : <span aria-hidden className="size-10 shrink-0 [@media(pointer:coarse)]:size-11" />
      ) : profile.activeOrganization?.permissions.includes('support.use') ? (
        <HelpButton />
      ) : null}
      <UserMenu profile={profile} variant="avatar" failed={failed} />
    </header>
  );
}

const tab = (active: boolean) =>
  cn(
    'flex min-h-14 w-full flex-col items-center justify-center gap-0.5 px-0 text-caption tracking-tight focus-visible:-outline-offset-2',
    active ? 'font-medium text-text' : 'text-text-3',
  );

function TabIcon({ icon: Icon, active }: { icon: LucideIcon; active: boolean }) {
  return (
    <span aria-hidden className={cn('grid h-7 w-12 place-items-center rounded-pill', active && 'bg-muted')}>
      <Icon strokeWidth={1.5} className="size-5" />
    </span>
  );
}

/** Phones: the main items as tabs; the rest are under "More" so Campaigns and Contacts are one press away. */
export function MobileTabBar({
  nav,
  permissions,
  pathname,
}: {
  nav: { main: NavItem[] };
  permissions: readonly string[] | null | undefined;
  pathname: string;
}) {
  const more = gate(nav.main.filter((i) => i.desktopOnly), permissions).filter((i) => !i.pending);
  return (
    <nav aria-label="Main" className="shrink-0 border-t border-border bg-canvas pb-[env(safe-area-inset-bottom)] md:hidden">
      <ul role="list" className="m-0 flex list-none p-0">
        {gate(nav.main.filter((i) => !i.desktopOnly), permissions).map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <li key={item.href} className="min-w-0 flex-1">
              {item.pending ? (
                <span aria-hidden className={tab(false)}>
                  <span className={cn(PLACEHOLDER.onCanvas, 'h-7 w-12 rounded-pill')} />
                  <span className={cn(PLACEHOLDER.onCanvas, 'h-2.5 w-10 rounded-pill')} />
                </span>
              ) : (
                <Link href={item.href} data-tour={`nav${item.href.replace('/', '-')}`} aria-current={active ? 'page' : undefined} className={tab(active)}>
                  <TabIcon icon={item.icon} active={active} />
                  <span className="max-w-full truncate">{item.label}</span>
                </Link>
              )}
            </li>
          );
        })}
        {more.length > 0 && (
          <li className="min-w-0 flex-1">
            <Menu.Root>
              <Menu.Trigger className={tab(more.some((i) => isActive(pathname, i.href)))}>
                <TabIcon icon={Ellipsis} active={more.some((i) => isActive(pathname, i.href))} />
                <span className="max-w-full truncate">More</span>
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Content side="top" align="end" sideOffset={8} collisionPadding={12} className={MENU.panel}>
                  {more.map((item) => (
                    <Menu.Item key={item.href} asChild>
                      <Link href={item.href} className={MENU.item}>
                        <item.icon aria-hidden strokeWidth={1.5} />
                        {item.label}
                      </Link>
                    </Menu.Item>
                  ))}
                </Menu.Content>
              </Menu.Portal>
            </Menu.Root>
          </li>
        )}
      </ul>
    </nav>
  );
}
