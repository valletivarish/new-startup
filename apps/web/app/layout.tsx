import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Geist, Instrument_Serif } from 'next/font/google';
import localFont from 'next/font/local';
import { ShellFrame } from '../components/AppShell';
import { AppProviders } from '../components/layout/AppProviders';
import { BRAND } from '../lib/brand';
import { SITE } from '../lib/seo';
import './globals.css';

// Display and UI face, variable weight.
const geist = Geist({
  subsets: ['latin', 'latin-ext'],
  variable: '--font-geist',
  display: 'swap',
});

// The condensed serif italic both Oripio references share (Synergos for the website, Voiceon
// for the app): one phrase per heading (.serif-accent, .site-italic). Preloaded: the website
// hero headline uses it above the fold.
const accentSerif = Instrument_Serif({
  subsets: ['latin', 'latin-ext'],
  weight: '400',
  style: ['italic'],
  variable: '--font-accent',
  display: 'swap',
});

// General Sans, as on the home page (components/landing/landing.tsx). Only the variable is set here:
// the signed-in app picks it up through its tokens (globals.css, [data-app-theme]); public pages
// load and apply it themselves.
const generalSans = localFont({
  src: [
    { path: './fonts/general-sans-400.woff2', weight: '400' },
    { path: './fonts/general-sans-500.woff2', weight: '500' },
    { path: './fonts/general-sans-600.woff2', weight: '600' },
    { path: './fonts/general-sans-700.woff2', weight: '700' },
  ],
  variable: '--font-general-sans',
  display: 'swap',
});

// Edge to edge on phones with a notch or a home indicator; every fixed edge of the app and the website
// pads itself with env(safe-area-inset-*), which is zero everywhere else.
export const viewport: Viewport = { themeColor: '#050505', viewportFit: 'cover' };

export const metadata: Metadata = {
  // Share-card and canonical addresses resolve against the real site, not whatever host built the page.
  metadataBase: new URL(SITE),
  // Everything is kept out of search results unless a page opts in (the public pages do, with publicPage()).
  // The app's screens, invite and reset links, and candidate links are never listed.
  robots: { index: false, follow: false },
  title: {
    default: `${BRAND.name} | AI phone screening for hiring teams`,
    template: `%s | ${BRAND.name}`,
  },
  description:
    'Add a job and your must-ask questions. HRVoice phones each candidate and sends you the recording, transcript and answers. You decide who moves forward.',
};

// Direction contract for design review. Ships in the HTML as a comment, never rendered.
const DIRECTION_CONTRACT =
  '<!-- THESIS: The website (components/landing): night and ink grounds with two warm paper bands, General Sans, one violet for the main action. FIRST VIEWPORT: what HRVoice does in two lines, Create account and Hear a sample call, and the real sample call playing in a card, its requirements ticking as the answers come. App screens keep their own D2 styling (Voiceon). -->';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // Browser extensions (screen recorders, password managers) add classes and attributes to
    // <html> and <body> before React loads. Ignore those two elements' own attributes only;
    // everything inside them is still checked.
    <html
      lang="en"
      className={`${geist.variable} ${accentSerif.variable} ${generalSans.variable}`}
      suppressHydrationWarning
    >
      <body suppressHydrationWarning>
        <div aria-hidden hidden dangerouslySetInnerHTML={{ __html: DIRECTION_CONTRACT }} />
        <AppProviders>
          <ShellFrame>{children}</ShellFrame>
        </AppProviders>
      </body>
    </html>
  );
}
