import type { Metadata } from 'next';
import Link from 'next/link';
import { CONTAINER } from '../components/site/kit';
import { PUBLIC, PublicNav } from '../components/site/public-shell';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <div className={`relative flex min-h-dvh flex-col overflow-hidden ${PUBLIC}`}>
      <PublicNav />
      <main id="main-content" className="pub-air flex flex-1 items-center pb-24 pt-36 md:pt-44">
        <div className={CONTAINER}>
          <p className="m-0 text-[0.9375rem] font-medium text-site-fg-3">404</p>
          <h1 className="pub-h1 m-0 mt-5 max-w-[16ch]">This page doesn’t exist</h1>
          <p className="m-0 mt-6 max-w-[48ch] text-[1.125rem] leading-relaxed text-site-fg-2">
            The link may be out of date, or the address may have a typo.
          </p>
          <div className="mt-8">
            <Link href="/" className="pbtn p">
              Go to the home page
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
