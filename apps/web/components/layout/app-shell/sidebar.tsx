'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PanelLeftClose, PanelLeftOpen, UserPlus, X } from 'lucide-react';
import { members as fetchMembers, type Me } from '@/lib/api';
import { teamKeys } from '@/components/settings/access';
import { cn } from '@/lib/utils';
import { BrandLink } from '@/components/brand/logo-mark';
import { buttonVariants } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Tooltip, TooltipProvider } from '@/components/ui/tooltip';
import { UserMenu, WorkspaceSwitcher } from './account';
import { readDismissed, showInviteCard, writeDismissed } from './invite-card-state';
import { gate, isActive, type NavItem } from './nav';
import { NavIcon } from './nav-icons';
import { PLACEHOLDER, RAIL } from './parts';

/*
  'auto' is a rail from 768 to 1023px and full width from 1024px. Toggling picks the opposite
  of what is on screen. Remembered per browser; the server renders 'auto', so a saved choice
  lands one frame after hydration on a full page load (client navigations read it at once).
*/
type SidebarMode = 'auto' | 'expanded' | 'collapsed';

const MODE_KEY = 'app-shell.sidebar';
const listeners = new Set<() => void>();
let savedMode: SidebarMode | null = null;

function readMode(): SidebarMode {
  if (savedMode === null) {
    try {
      const value = window.localStorage.getItem(MODE_KEY);
      savedMode = value === 'expanded' || value === 'collapsed' ? value : 'auto';
    } catch {
      savedMode = 'auto';
    }
  }
  return savedMode;
}

function writeMode(next: SidebarMode) {
  savedMode = next;
  try {
    window.localStorage.setItem(MODE_KEY, next);
  } catch {
    // Storage blocked: the choice lasts until the page reloads.
  }
  listeners.forEach((notify) => notify());
}

function subscribeMode(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

const DESKTOP = '(min-width: 1024px)';
function subscribeDesktop(notify: () => void) {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
}

/**
 * A nav row. The icon sits at the same x in the rail and when the sidebar is open, so only the
 * label comes and goes. In the rail the label is read out and shown as a tooltip.
 */
function NavRow({ item, active, rail }: { item: NavItem; active: boolean; rail: boolean }) {
  const link = (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex min-h-10 items-center gap-3 overflow-hidden rounded-input px-3 text-label transition-[background-color,color,box-shadow] duration-150 [@media(pointer:coarse)]:min-h-11',
        active
          ? 'bg-canvas font-medium text-text shadow-xs'
          : 'text-text-2 hover:bg-[color-mix(in_srgb,var(--canvas)_72%,transparent)] hover:text-text active:bg-canvas',
      )}
    >
      <NavIcon href={item.href} fallback={item.icon} play={0} />
      <span className={cn('min-w-0 whitespace-nowrap', LABEL)}>{item.label}</span>
    </Link>
  );
  return (
    <li>
      {rail ? (
        <Tooltip content={item.label} side="right">
          {link}
        </Tooltip>
      ) : (
        link
      )}
    </li>
  );
}

function NavList({
  items,
  pathname,
  rail,
}: {
  items: (NavItem & { pending: boolean })[];
  pathname: string;
  rail: boolean;
}) {
  return (
    <ul role="list" className="m-0 flex list-none flex-col gap-0.5 p-0">
      {items.map((item) =>
        item.pending ? (
          // Same geometry as a row, so nothing moves when permissions arrive.
          <li key={item.href} aria-hidden className="flex h-10 items-center gap-3 overflow-hidden px-3">
            <span className={cn(PLACEHOLDER.onGround, 'size-[1.125rem] shrink-0 rounded-xs')} />
            <span className={cn(PLACEHOLDER.onGround, 'h-3 w-20 shrink-0 rounded-pill', LABEL)} />
          </li>
        ) : (
          <NavRow key={item.href} item={item} active={isActive(pathname, item.href)} rail={rail} />
        ),
      )}
    </ul>
  );
}

/** A label beside an anchored icon. Hidden (still read out) in the rail; fades as the sidebar folds. */
const LABEL = cn(
  'transition-[opacity,transform] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none',
  'group-data-[rail=on]/side:-translate-x-2 group-data-[rail=on]/side:opacity-0',
  'max-lg:group-data-[rail=auto]/side:-translate-x-2 max-lg:group-data-[rail=auto]/side:opacity-0',
  'group-data-[folding]/side:-translate-x-2 group-data-[folding]/side:opacity-0',
);

/** How long the sidebar takes to fold or open; matches duration-[240ms] below. */
const MOVE_MS = 240;

/** D2's bottom card. Leaves short screens (under 800px tall) to the nav, and the rail. */
function InviteCard({ contactLabel, userId }: { contactLabel: string; userId: string }) {
  // Only someone alone in the workspace needs the nudge; it also goes away when dismissed (kept per person, per browser).
  const team = useQuery({ queryKey: teamKeys.members, queryFn: fetchMembers });
  const [dismissed, setDismissed] = useState<boolean | undefined>(undefined);
  useEffect(() => setDismissed(readDismissed(userId)), [userId]);
  if (!showInviteCard({ memberCount: team.data?.members.length, dismissed })) return null;
  return (
    <div
      className={cn(
        'relative rounded-card-sm border border-border bg-canvas p-4 shadow-xs [@media(max-height:50rem)]:hidden',
        RAIL.hidden,
      )}
    >
      <IconButton
        label="Hide this"
        variant="quiet"
        size="sm"
        className="absolute right-1.5 top-1.5"
        onClick={() => {
          writeDismissed(userId);
          setDismissed(true);
        }}
      >
        <X aria-hidden strokeWidth={1.5} />
      </IconButton>
      <span aria-hidden className="grid size-8 place-items-center rounded-[8px] border border-border bg-subtle text-text-2">
        <UserPlus strokeWidth={1.5} className="size-4" />
      </span>
      <p className="mb-0 mt-3 text-label font-semibold text-text">Invite your team</p>
      <p className="mb-0 mt-1 text-meta text-text-2">Bring in the people who review {contactLabel} with you.</p>
      <Link
        href="/settings/team?invite=1"
        className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'mt-3 shadow-xs')}
      >
        Invite a teammate
      </Link>
    </div>
  );
}

/** The desktop and tablet sidebar, sitting directly on the ground (D2). Hidden on phones. */
export function Sidebar({
  profile,
  permissions,
  failed,
  nav,
  pathname,
  contactLabel,
}: {
  profile: Me | null;
  /** The profile didn't load: the account row offers Try again and Sign out. */
  failed?: { retry: () => void };
  /** undefined while unknown: gated rows wait as placeholders. null: only ungated rows. */
  permissions: readonly string[] | null | undefined;
  nav: { main: NavItem[] };
  pathname: string;
  /** Plural contact noun from the use case, lower case ("candidates"). */
  contactLabel: string;
}) {
  const mode = useSyncExternalStore(subscribeMode, readMode, () => 'auto' as const);
  const desktop = useSyncExternalStore(subscribeDesktop, () => window.matchMedia(DESKTOP).matches, () => true);
  const rail = mode === 'collapsed' || (mode === 'auto' && !desktop);

  const railAttr = mode === 'collapsed' ? 'on' : mode === 'expanded' ? 'off' : 'auto';

  // Toggling slides the sidebar's width (and the page's with it) over MOVE_MS. The content keeps
  // its open width and the aside clips it, so nothing re-wraps on the way; labels fade while folding.
  const [moving, setMoving] = useState<false | 'opening' | 'folding'>(false);
  const moveTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(moveTimer.current), []);
  function toggle() {
    window.clearTimeout(moveTimer.current);
    setMoving(rail ? 'opening' : 'folding');
    moveTimer.current = window.setTimeout(() => setMoving(false), MOVE_MS);
    if (rail) writeMode(desktop ? 'auto' : 'expanded');
    else writeMode(desktop ? 'collapsed' : 'auto');
  }

  return (
    // One provider: once a tooltip is open, the next opens at once.
    <TooltipProvider>
      {/* The aside keeps the layout width (rail or full); the panel inside can grow over the page. */}
      <aside
        aria-label="Sidebar"
        data-rail={railAttr}
        data-moving={moving || undefined}
        data-folding={moving === 'folding' || undefined}
        className={cn(
          'group/side relative hidden w-[15.5rem] shrink-0 md:block',
          // Only while someone toggles it: a saved choice landing after hydration must not slide.
          'data-[moving]:transition-[width] data-[moving]:duration-[240ms] data-[moving]:ease-[var(--ease-out)] motion-reduce:transition-none',
          // CSS decides the auto rail, so the server's first paint is right at every width.
          mode === 'collapsed' && 'w-[4.5rem]',
          mode === 'auto' && 'max-lg:w-[4.5rem]',
        )}
      >
        <div className="absolute inset-y-0 left-0 flex w-full flex-col overflow-hidden bg-ground px-4 pb-3">
          {/* While the width animates the content keeps its open width, so nothing re-wraps. */}
          <div className="flex min-h-0 w-full flex-1 flex-col group-data-[moving]/side:w-[13.5rem]">
            {/* 64px tall from the canvas's 12px top margin, so it lines up with the canvas header. */}
            <div className="mt-3 flex h-16 shrink-0 items-center justify-between gap-1 group-data-[rail=on]/side:h-auto group-data-[rail=on]/side:flex-col group-data-[rail=on]/side:items-start group-data-[rail=on]/side:py-2 max-lg:group-data-[rail=auto]/side:h-auto max-lg:group-data-[rail=auto]/side:flex-col max-lg:group-data-[rail=auto]/side:items-start max-lg:group-data-[rail=auto]/side:py-2">
              <BrandLink href="/jobs" className="px-1" labelClassName={RAIL.srOnly} />
              <IconButton label={rail ? 'Expand sidebar' : 'Collapse sidebar'} variant="quiet" tooltipSide="right" onClick={toggle}>
                {rail ? <PanelLeftOpen strokeWidth={1.5} /> : <PanelLeftClose strokeWidth={1.5} />}
              </IconButton>
            </div>

            <div className="mt-1">
              <WorkspaceSwitcher profile={profile} rail={rail} failed={Boolean(failed)} />
            </div>

            {/* Negative margin plus padding: focus outlines are not clipped by the scroll box. */}
            <nav aria-label="Main" className="-mx-2 mt-4 min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 py-1">
              <NavList items={gate(nav.main, permissions)} pathname={pathname} rail={rail} />
            </nav>

            <div className="mt-3 flex shrink-0 flex-col gap-2">
              {permissions?.includes('users.invite') ? <InviteCard contactLabel={contactLabel} userId={profile?.user.id ?? ''} /> : null}
              <UserMenu profile={profile} variant="row" rail={rail} failed={failed} />
            </div>
          </div>
        </div>
      </aside>
    </TooltipProvider>
  );
}
