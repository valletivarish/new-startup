import type { ReactNode } from 'react';
import localFont from 'next/font/local';
import Link from 'next/link';
import { Logo } from '@/components/landing/footer';
import { BRAND } from '@/lib/brand';
import { AuthPitch } from '@/components/auth/pitch';
import './auth.css';

// General Sans, as on the home page (components/landing/landing.tsx).
const generalSans = localFont({
  src: [
    { path: '../../app/fonts/general-sans-400.woff2', weight: '400' },
    { path: '../../app/fonts/general-sans-500.woff2', weight: '500' },
    { path: '../../app/fonts/general-sans-600.woff2', weight: '600' },
    { path: '../../app/fonts/general-sans-700.woff2', weight: '700' },
  ],
  variable: '--font-general-sans',
  display: 'swap',
});

/*
  Auth pages (sign in, create account, reset, invite) in the home page's world: night ground,
  cream ink, hairlines, one violet, and the footer’s haze and grain. auth.css
  re-points the app tokens under .auth, so the shared fields, buttons and alerts follow.
*/
export function AuthShell({
  children,
  pitch,
}: {
  children: ReactNode;
  /** Other words beside the card (the sign-up steps). */ pitch?: ReactNode;
}) {
  return (
    <div className={`auth ${generalSans.variable}`}>
      <div className="mx-auto flex w-full flex-1 max-w-[80rem] flex-col px-4 pt-3 sm:px-8 sm:pt-5 lg:px-12">
        <header className="flex items-center justify-between gap-3">
          <Link href="/" className="auth-logo">
            <Logo />
            <span className="truncate">{BRAND.name}</span>
          </Link>
          <Link href="/" className="auth-pill">
            Back to home
          </Link>
        </header>

        <div className="grid flex-1 content-center items-center gap-8 py-6 sm:py-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,27rem)] lg:gap-16">
          <main className="auth-card w-full max-w-[27rem] justify-self-center p-6 sm:p-8 lg:col-start-2 lg:row-start-1">
            {children}
          </main>

          <aside className="w-full max-w-[27rem] justify-self-center lg:col-start-1 lg:row-start-1 lg:max-w-[34rem] lg:justify-self-start">
            {pitch ?? (
              <AuthPitch
                title={
                  <>
                    HRVoice makes the screening calls.{' '}
                    <span className="text-text-2">You decide who&rsquo;s&nbsp;next.</span>
                  </>
                }
                sub="It phones each candidate with your must-ask questions and hands you the recording, transcript and answers."
              />
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
