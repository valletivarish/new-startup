'use client';

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import type { Me } from '@/lib/api';
import { meQueryKey, useMe } from '@/lib/use-me';
import { useOnline } from '@/lib/use-online';
import { useUseCase } from '@/lib/use-cases';
import { Breadcrumb, type Crumb } from '@/components/ui/breadcrumb';
import { OfflineBanner } from '@/components/ui/offline-banner';
import { openCommandMenu, searchTitle } from '@/components/layout/CommandMenu';
import { UserMenu } from '@/components/layout/app-shell/account';
import { MobileTabBar, MobileTopBar } from '@/components/layout/app-shell/mobile';
import { useFirstGoal } from '@/components/home/first-goal';
import { buildNav, isAppPath, routeHeader } from '@/components/layout/app-shell/nav';
import { productOfPath } from '@/lib/products';
import { Sidebar } from '@/components/layout/app-shell/sidebar';
import { ProductSwitcher } from '@/components/layout/app-shell/product-switcher';
import { HelpButton } from '@/components/support/help-panel';
import { ProductTour } from '@/components/tour/product-tour';
import { NoWorkspace } from '@/components/layout/no-workspace';
import { VerifyEmailBar } from '@/components/layout/verify-email-bar';

const noSubscribe = () => () => {};
const isApple = () => /Mac|iPhone|iPad|iPod/.test(navigator.platform);

export interface AppShellProps {
  /**
   * The signed-in person as the page loaded it. While it is null the shell uses the cached
   * useMe() answer, and draws placeholders until one arrives.
   */
  profile: Me | null;
  children: ReactNode;
  /**
   * Left of the canvas header (desktop and tablet). Defaults to the current section's name
   * ("Jobs"). Not a heading: the page keeps its own h1 in PageHeader.
   */
  title?: ReactNode;
  /** Replaces the title on desktop with a trail, e.g. [{ label: 'Jobs', href: '/jobs' }, { label: job.title }]. */
  breadcrumb?: Crumb[];
  /**
   * Compact header controls (an icon button or one small pill), in the canvas header and the
   * phone top bar. The page's main action belongs in its PageHeader.
   */
  actions?: ReactNode;
}

type Header = Omit<AppShellProps, 'children'>;
const HeaderSlot = createContext<(header: Header | null) => void>(() => {});

/**
 * Mounted once, in the root layout. Inside the app's routes it draws the frame, so the sidebar and
 * header stay put while pages change; everywhere else (the website, sign-in) it does nothing.
 */
export function ShellFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return isAppPath(pathname) ? <Frame pathname={pathname}>{children}</Frame> : children;
}

/**
 * What each page says about itself to the frame (title, trail, header actions, the profile it
 * loaded). Renders its children in place: the frame around them belongs to ShellFrame.
 */
export function AppShell({ children, ...header }: AppShellProps) {
  const setHeader = useContext(HeaderSlot);
  // Every render, so the header follows the page's data; the frame's own render doesn't re-render the page.
  useLayoutEffect(() => {
    setHeader(header);
  });
  useLayoutEffect(() => () => setHeader(null), [setHeader]);
  return <>{children}</>;
}

/**
 * The app frame (D2): the sidebar sits on the ground, the page scrolls inside a white inset
 * canvas with a 64px header. Phones get a top bar and a bottom tab bar instead of the sidebar.
 */
function Frame({ children, pathname }: { children: ReactNode; pathname: string }) {
  const [header, setHeader] = useState<Header | null>(null);
  const { profile: pageProfile = null, actions } = header ?? {};
  // The page's own words win; until it speaks (the server's HTML, the first client render) the route's.
  const fixed = routeHeader(pathname);
  const title = header?.title ?? fixed.title;
  const breadcrumb = header?.breadcrumb ?? fixed.breadcrumb;
  const main = useRef<HTMLDivElement>(null);
  // Pages share one scroll box, so the frame does what the browser does per page: a new page starts at the
  // top; Back and Forward return to where that page was (waiting for its content to be tall enough).
  const positions = useRef(new Map<string, number>());
  const here = useRef(pathname);
  const popped = useRef(false);
  useEffect(() => {
    const onPop = () => (popped.current = true);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useLayoutEffect(() => {
    here.current = pathname;
    const box = main.current;
    const want = popped.current ? (positions.current.get(pathname) ?? 0) : 0;
    popped.current = false;
    if (!box) return;
    box.scrollTop = 0;
    if (!want) return;
    let tries = 0;
    const stop = () => {
      window.clearInterval(timer);
      box.removeEventListener('wheel', stop);
      box.removeEventListener('touchstart', stop);
      box.removeEventListener('keydown', stop);
    };
    const timer = window.setInterval(() => {
      box.scrollTop = want;
      if (Math.abs(box.scrollTop - want) < 2 || ++tries > 40) stop();
    }, 50);
    // Someone scrolling for themselves wins.
    box.addEventListener('wheel', stop, { passive: true });
    box.addEventListener('touchstart', stop, { passive: true });
    box.addEventListener('keydown', stop);
    return stop;
  }, [pathname]);
  const queryClient = useQueryClient();
  // The frame hydrates before the page under it. If it fetched /me itself, the answer could land before the
  // page hydrates and its first render would differ from the server's HTML. So it only watches the cache
  // (the page's own useMe fetches) and fetches for itself only when no page has spoken for a while.
  const [fetchMe, setFetchMe] = useState(false);
  const spoken = useRef(false);
  spoken.current = header !== null;
  useEffect(() => {
    setFetchMe(false);
    const timer = window.setTimeout(() => !spoken.current && setFetchMe(true), 2000);
    return () => window.clearTimeout(timer);
  }, [pathname]);
  const me = useMe({ enabled: fetchMe });
  const profile = pageProfile ?? me.data ?? null;
  const online = useOnline();
  const { labels } = useUseCase();
  const product = productOfPath(pathname);
  const [goal] = useFirstGoal(profile?.activeOrganization?.id);
  const nav = useMemo(() => buildNav(labels, product, goal), [labels, product, goal]);
  const apple = useSyncExternalStore(noSubscribe, isApple, () => true);

  // Pages still load their own profile. Keep the shared cache on it, so the command menu and the
  // next page's shell agree with this page.
  useEffect(() => {
    if (pageProfile) queryClient.setQueryData(meQueryKey, pageProfile);
  }, [pageProfile, queryClient]);

  // undefined while unknown (gated items wait as placeholders); null when there is no workspace
  // or the profile failed to load (only ungated items show).
  // `platform.admin` is not a company permission: it marks the platform owner (cost dashboard).
  const permissions = profile
    ? [...(profile.activeOrganization?.permissions ?? []), ...(profile.isPlatformAdmin ? ['platform.admin'] : [])]
    : me.isError
      ? null
      : undefined;
  // The profile didn't load: the shell says so and offers Try again and Sign out, instead of pulsing placeholders.
  const failed = !profile && me.isError ? { retry: () => void me.refetch() } : undefined;
  // No workspace open (never had one, removed, or paused): every page leads to the one screen that
  // says so and offers what to do. Your account stays reachable, it needs no workspace.
  if (profile && !profile.activeOrganization && !pathname.startsWith('/settings/account')) {
    return <NoWorkspace profile={profile} />;
  }
  // Top-level pages already name themselves in their h1, so the bar doesn't repeat it.
  const heading = title;

  return (
    // Fixed: the canvas scrolls, never the document.
    <HeaderSlot.Provider value={setHeader}>
      <div
        data-app-shell
        data-app-theme
        className="fixed inset-0 flex flex-col bg-ground pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] text-text md:flex-row md:pb-[env(safe-area-inset-bottom)]"
      >
        <a
          href="#main-content"
          className="fixed left-3 top-3 z-[60] -translate-y-[200%] rounded-button bg-canvas px-4 py-2.5 text-label font-medium text-text shadow-float focus:translate-y-0"
        >
          Skip to content
        </a>

        <Sidebar
          profile={profile}
          permissions={permissions}
          failed={failed}
          nav={nav}
          pathname={pathname}
          contactLabel={labels.contact.many.toLowerCase()}
        />
        <MobileTopBar profile={profile} actions={actions} failed={failed} />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col md:py-3 md:pr-3">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-t-canvas bg-canvas md:rounded-canvas md:shadow-card">
            <header className="hidden h-16 shrink-0 items-center gap-3 border-b border-border pl-6 pr-5 md:flex">
              <ProductSwitcher />
              {breadcrumb?.length || heading ? <span aria-hidden className="h-5 w-px shrink-0 bg-border" /> : null}
              <div className="min-w-0 flex-1">
                {breadcrumb?.length ? (
                  <Breadcrumb items={breadcrumb} />
                ) : heading ? (
                  <p className="m-0 truncate text-title font-medium text-text">{heading}</p>
                ) : null}
              </div>
              {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
              {product.ready ? (
              <button
                type="button"
                onClick={() => openCommandMenu()}
                aria-haspopup="dialog"
                aria-keyshortcuts={apple ? 'Meta+K' : 'Control+K'}
                className="flex h-10 w-[22rem] min-w-[11rem] shrink items-center gap-2.5 rounded-input bg-subtle px-4 text-left text-label text-text-3 transition-colors hover:bg-muted hover:text-text-2 [@media(pointer:coarse)]:h-11"
              >
                <Search aria-hidden strokeWidth={1.5} className="size-[1.125rem] shrink-0" />
                <span className="min-w-0 flex-1 truncate">{searchTitle(labels)}</span>
              </button>
              ) : null}
              {permissions === undefined ? (
                // Holds the help button's place until permissions arrive, so the search pill doesn't slide left.
                <span aria-hidden className="size-10 shrink-0 [@media(pointer:coarse)]:size-11" />
              ) : permissions?.includes('support.use') ? (
                <HelpButton />
              ) : null}
              <UserMenu profile={profile} variant="avatar" failed={failed} />
            </header>

            <OfflineBanner online={online} />

            <div
              id="main-content"
              ref={main}
              onScroll={(event) => positions.current.set(here.current, event.currentTarget.scrollTop)}
              tabIndex={-1}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none"
            >
              {/* Inside the scroll, so it moves off the page title instead of sitting on it. */}
              <VerifyEmailBar profile={profile} />
              {children}
            </div>
          </div>
        </div>

        <MobileTabBar nav={nav} permissions={permissions} pathname={pathname} />
        <ProductTour userId={profile?.user.id ?? null} />
      </div>
    </HeaderSlot.Provider>
  );
}
