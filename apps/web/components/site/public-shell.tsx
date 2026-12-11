import localFont from 'next/font/local';
import Link from 'next/link';
import { Logo } from '../landing/footer';
import { HEADER_LINKS, SIGN_IN_HREF, SIGNUP_HREF, WORDMARK } from './kit';
import { SiteMenu } from './menu';
import './public.css';

// General Sans, as on the home page (components/landing/landing.tsx).
const generalSans = localFont({
  src: [
    { path: '../../app/fonts/general-sans-400.woff2', weight: '400' },
    { path: '../../app/fonts/general-sans-500.woff2', weight: '500' },
    { path: '../../app/fonts/general-sans-600.woff2', weight: '600' },
  ],
  variable: '--font-general-sans',
  display: 'swap',
});

/** The root class of a public page in the home page's look (public.css). */
export const PUBLIC = `pub ${generalSans.variable}`;

// The nav's section links point at the home page's sections, so they need the leading slash here.
const NAV = HEADER_LINKS.map((l) => (l.href.startsWith('#') ? { ...l, href: `/${l.href}` as const } : l));

export function HomeLogo() {
  return (
    <Link className="logo" href="/" aria-label={`${WORDMARK} home`}>
      <Logo />
      {WORDMARK}
    </Link>
  );
}

/** The home page's nav and skip link, for the pages around it. */
export function PublicNav() {
  return (
    <>
      <a
        href="#main-content"
        className="fixed left-3 top-3 z-[60] inline-flex h-11 -translate-y-[200%] items-center rounded-full bg-[#6b3bff] px-4 text-[0.875rem] font-medium text-[#f4efe6] focus:translate-y-0"
      >
        Skip to content
      </a>
      <nav className="pnav" aria-label="Main">
        <div className="bar">
          <HomeLogo />
          <ul role="list">
            {NAV.map((l) => (
              <li key={l.href}>
                <Link href={l.href}>{l.label}</Link>
              </li>
            ))}
          </ul>
          <Link className="in" href={SIGN_IN_HREF}>
            Sign in
          </Link>
          <Link className="pbtn p" href={SIGNUP_HREF}>
            Create account
          </Link>
          <SiteMenu links={NAV} className="menu" />
        </div>
      </nav>
    </>
  );
}
