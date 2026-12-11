import Link from 'next/link';
import { SiteFooter } from '../footer';
import { CONTAINER } from '../kit';
import { PUBLIC, PublicNav } from '../public-shell';
import { POLICY_READY } from './ready';
import { LAST_UPDATED, type Block, type LegalDoc } from './types';

function Blocks({ blocks }: { blocks: readonly Block[] }) {
  return (
    <>
      {blocks.map((b, i) =>
        typeof b === 'string' ? (
          <p key={i} className="m-0 mt-4 text-site-fg-2">
            {b}
          </p>
        ) : (
          <ul key={i} role="list" className="m-0 mt-4 grid list-none gap-3 p-0">
            {b.list.map((item, j) => (
              <li key={j} className="flex gap-3 text-site-fg-2">
                <span aria-hidden className="mt-[0.65em] size-1.5 shrink-0 rounded-full bg-site-lime" />
                <span className="min-w-0">{item}</span>
              </li>
            ))}
          </ul>
        ),
      )}
    </>
  );
}

/** The site shell around a long-form legal text. Not ready yet: a short honest note instead. */
export function LegalPage({ doc }: { doc: LegalDoc }) {
  return (
    <div className={`site relative ${PUBLIC}`}>
      <PublicNav />
      <main id="main-content" className="pb-8 md:pb-12">
        <header id="top" className="pub-air border-b border-site-line pb-14 pt-32 md:pb-20 md:pt-44">
          <div className={CONTAINER}>
            <p className="m-0 text-[0.9375rem] font-medium text-site-fg-3">Legal</p>
            <h1 className="pub-h1 m-0 mt-5 max-w-[16ch] text-site-fg">{doc.title}</h1>
            {POLICY_READY ? (
              <>
                <p className="m-0 mt-6 max-w-[60ch] text-[1.125rem] leading-relaxed text-site-fg-2">
                  {doc.description}
                </p>
                <p className="m-0 mt-4 text-[0.9375rem] text-site-fg-3">Last updated {LAST_UPDATED}</p>
              </>
            ) : (
              <>
                <p className="m-0 mt-6 max-w-[60ch] text-[1.125rem] leading-relaxed text-site-fg-2">
                  This page is being finalised.
                </p>
                <div className="mt-8">
                  <Link href="/" className="pbtn p">
                    Back to the home page
                  </Link>
                </div>
              </>
            )}
          </div>
        </header>

        {POLICY_READY ? (
          <div className={`${CONTAINER} grid grid-cols-1 gap-10 py-12 md:py-16 lg:grid-cols-12 lg:gap-16`}>
            <nav aria-label="Contents" className="lg:sticky lg:top-28 lg:col-span-4 lg:self-start">
              <h2 className="m-0 text-[0.8125rem] font-medium text-site-fg-3">Contents</h2>
              <ol className="m-0 mt-2 grid list-none gap-x-6 p-0 sm:grid-cols-2 lg:grid-cols-1">
                {doc.sections.map((s, i) => (
                  <li key={s.id}>
                    <a
                      href={`#${s.id}`}
                      className="inline-flex min-h-11 items-center gap-2 text-[0.9375rem] text-site-fg-2 no-underline transition-colors hover:text-site-fg"
                    >
                      <span className="w-6 text-site-fg-3 tabular-nums">{i + 1}.</span>
                      {s.title}
                    </a>
                  </li>
                ))}
              </ol>
            </nav>
            <article className="prose-legal min-w-0 lg:col-span-8">
              {doc.intro.map((p, i) => (
                <p key={i} className="m-0 mb-4 text-site-fg">
                  {p}
                </p>
              ))}
              {doc.sections.map((s, i) => (
                <section
                  key={s.id}
                  id={s.id}
                  aria-labelledby={`${s.id}-title`}
                  className="scroll-mt-28 border-t border-site-line pb-10 pt-10 first-of-type:mt-10"
                >
                  <h2 id={`${s.id}-title`} className="pub-h2 m-0 max-w-[40ch] text-site-fg">
                    {i + 1}. {s.title}
                  </h2>
                  <Blocks blocks={s.blocks} />
                </section>
              ))}
            </article>
          </div>
        ) : null}
      </main>
      <SiteFooter />
    </div>
  );
}
