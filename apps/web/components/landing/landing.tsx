import localFont from 'next/font/local';
import Link from 'next/link';
import { Check, FileSpreadsheet, Globe, Pause, Play, Plug, UserPlus } from 'lucide-react';
import { OpenChatButton } from '../site/chat';
import { FAQ } from '../site/faq';
import { HEADER_LINKS, SIGN_IN_HREF, SIGNUP_HREF, WORDMARK } from '../site/kit';
import { SiteMenu } from '../site/menu';
import { clock, DURATION } from '../site/sample-call-timeline';
import { SAMPLE_CALL } from '../site/sample-data';
import { FaqItem, PriceCalc } from './bits';
import { CallDemo } from './call-demo';
import { Footer, Logo } from './footer';
import { HowItWorks } from './how-it-works';
import { LandingMotion } from './landing-motion';
import { Products } from './products';
import './landing.css';
import './motion.css';

// General Sans, by the Indian Type Foundry (ITF Free Font License), served from this site.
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

function HearSample() {
  return (
    <button className="btn s" type="button" data-hero-play data-in="cta">
      <Play aria-hidden fill="currentColor" className="i-play" />
      <Pause aria-hidden fill="currentColor" className="i-pause" />
      Hear a sample call <span className="muted">{clock(DURATION)}</span>
    </button>
  );
}

const SOURCES = [
  { icon: UserPlus, title: 'Add people one by one', text: 'Type in a candidate’s name and phone number.' },
  {
    icon: FileSpreadsheet,
    title: 'Upload a list or resumes',
    text: 'Upload a spreadsheet of names and phone numbers, or a folder of resume PDFs.',
  },
  {
    icon: Globe,
    title: 'An Apply form on your website',
    text: 'People who apply on your careers page go straight to HRVoice. Whoever runs your website adds it by pasting one line.',
  },
  {
    icon: Plug,
    title: 'Connect your other software',
    text: 'Your developers can send candidates to HRVoice and get each call’s answers back in your own tools.',
    link: { href: '/developers', label: 'For developers' },
  },
] as const;

const PEOPLE = [
  {
    name: SAMPLE_CALL.candidate,
    note: '4 years, 30 days notice',
    fit: 'meets',
    label: 'Meets all',
  },
  {
    name: 'Kavya Menon',
    note: '5 years, 15 days notice',
    fit: 'meets',
    label: 'Meets all',
  },
  {
    name: 'Rohan Das',
    note: '90 days notice, asks for remote',
    fit: 'look',
    label: 'Needs a look',
  },
  {
    name: 'Arjun Nair',
    note: '1 year as a software engineer',
    fit: 'no',
    label: 'Doesn’t meet',
  },
] as const;

/** A few of Priya's answers, each with the second it was said. */
const ANSWERS = [
  {
    q: 'Notice period',
    a: '30 days, can be shortened',
    at: 19.34,
    hear: 'the notice period answer',
  },
  {
    q: 'Expected salary',
    a: 'About ₹18 lakh a year',
    at: 45.73,
    hear: 'the salary answer',
  },
  {
    q: 'Three office days in Pune',
    a: 'Works for her, lives in Pune',
    at: 38.62,
    hear: 'the office days answer',
  },
] as const;

/** The recording's shape: a fixed drawing, the first 22 bars played. */
const WAVE = Array.from({ length: 56 }, (_, i) => 18 + Math.abs(Math.sin(i * 1.7) * 62 + Math.sin(i * 0.6) * 20));

function TimeButton({ at, label }: { at: number; label?: string }) {
  return (
    <button
      type="button"
      className="tc"
      data-seek={at}
      aria-label={label ? `Hear ${label} at ${clock(at)}` : undefined}
    >
      <Play aria-hidden fill="currentColor" />
      {clock(at)}
    </button>
  );
}

const PRE_PAINT = `(function(d){if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;d.classList.add('lp-pre');var s=false;try{s=sessionStorage.getItem('nx-intro2')==='1'}catch(e){}if(!s&&!/[?&]noloader/.test(location.search))d.classList.add('lp-show-loader');setTimeout(function(){d.classList.remove('lp-pre','lp-show-loader')},4000)})(document.documentElement)`;

const SAMPLE_QUESTION = 'What does the call actually sound like?';
const SAMPLE_SENTENCE = ' Play the 83-second sample call and judge for yourself.';

/**
 * nexstopp.com: the first call handled for you, with HRVoice (the product that is ready) and a real
 * sample call in the first view, where candidates
 * come from, what comes back after each call, the setup, the price, questions, and a last
 * Create account. One list names every product and marks which are not ready yet. Dark night and ink, two warm paper bands, one violet for the main action.
 */
export function Landing() {
  return (
    <div className={`lp ${generalSans.variable}`}>
      {/* Before the first paint: hide the hero for the intro (first visit) or its entrance. Cleared after 4 s at most. */}
      <script dangerouslySetInnerHTML={{ __html: PRE_PAINT }} />
      <a href="#main-content" className="btn p skip">
        Skip to content
      </a>
      <div className="lp-intro" aria-hidden data-intro>
        <svg className="lp-intro__svg" data-intro-svg>
          <path data-intro-thread />
        </svg>
        <div className="lp-intro__flood" data-intro-flood />
      </div>
      <span className="lp-intro__mark" aria-hidden data-intro-mark />

      <nav className="nav dk" aria-label="Main">
        <div className="bar">
          <Link className="logo" href="/" aria-label={`${WORDMARK} home`}>
            <Logo />
            {WORDMARK}
          </Link>
          <ul>
            {HEADER_LINKS.map((l) => (
              <li key={l.href}>
                {l.href.startsWith('/') ? <Link href={l.href}>{l.label}</Link> : <a href={l.href}>{l.label}</a>}
              </li>
            ))}
          </ul>
          <Link className="in" href={SIGN_IN_HREF}>
            Sign in
          </Link>
          <Link className="btn p" href={SIGNUP_HREF}>
            Create account
          </Link>
          <SiteMenu links={HEADER_LINKS} className="menu" />
        </div>
      </nav>

      <main id="main-content">
        <header id="top" className="hero dk" data-hero data-ground="hero">
          <div className="hero-bg" aria-hidden data-hero-bg>
            <i className="glow" />
            <i className="haze" />
            <i className="beams" />
            <canvas className="grain" data-grain />
          </div>
          <canvas className="silk" aria-hidden data-silk />
          <div className="wrap copy">
            <h1 className="h1" data-h1>
              <span className="ln">The first call,</span> <span className="ln">handled for you</span>
            </h1>
            <p className="lede" data-in="lede">
              HRVoice is ready today: it phones your job applicants, asks your <span className="nowrap">must-ask</span>{' '}
              questions and sends you every answer. Calls for support, sales and reception are next.
            </p>
            <div className="ctas">
              <Link className="btn p" href={SIGNUP_HREF} data-in="cta" data-magnet>
                Create account
              </Link>
              <HearSample />
            </div>
          </div>
          <div className="stage" data-stage />
        </header>

        <div className="p3" data-p3>
          <svg className="thread" data-thread aria-hidden focusable="false">
            <path data-thread-path />
          </svg>
          <section
            id="product"
            className="story wrap dk"
            data-sec
            data-ground="hero"
            aria-labelledby="product-h"
          >
            <h2 id="product-h" className="h2 center" data-words>
              Hear a sample screening call
            </h2>
            <p className="lede center" style={{ maxWidth: '40rem' }}>
              How HRVoice sounds on the phone with a candidate.
            </p>
            <CallDemo />
          </section>

          <section className="sec dk" data-sec data-ground="ink" aria-labelledby="sources-h">
            <div className="wrap">
              <h2 id="sources-h" className="h2" data-words>
                Bring candidates in the way you already work
              </h2>
              <p className="lede" style={{ maxWidth: '50rem' }}>
                Add candidates yourself, or let them come in from your website or the software you already use.
              </p>
              <ul className="cols5">
                {SOURCES.map((s) => (
                  <li key={s.title} data-pop>
                    <span className="frag" aria-hidden>
                      <s.icon strokeWidth={1.5} />
                    </span>
                    <h3>{s.title}</h3>
                    <p>{s.text}</p>
                    {'link' in s ? (
                      <Link className="more" href={s.link.href}>
                        {s.link.label}
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section className="sec pp" id="after" data-sec data-ground="paper" data-flip aria-labelledby="after-h">
            <div className="wrap">
              <h2 id="after-h" className="h2" data-words>
                After every call, you read it in a minute
              </h2>
              <p className="lede" style={{ maxWidth: '46rem' }}>
                Each candidate comes back sorted against the requirements you wrote. You decide who moves forward.
                HRVoice never rejects anyone.
              </p>
              <div className="record dk" data-pop>
                <ul className="r-list">
                  {PEOPLE.map((p, i) => (
                    <li key={p.name} className={i === 0 ? 'lrow sel' : 'lrow'}>
                      <span className="nm">
                        <b>{p.name}</b>
                        <span>{p.note}</span>
                      </span>
                      <span className={`chip ${p.fit}`}>{p.label}</span>
                    </li>
                  ))}
                </ul>
                <div className="r-sum">
                  <div className="sumhead">
                    <b>{SAMPLE_CALL.candidate}</b>
                    <span className="chip meets">Meets all</span>
                  </div>
                  <p className="sumend">The call ended at {clock(DURATION)}. She answered all 6 questions.</p>
                  <p className="sumtxt">
                    About four years as a software engineer, mostly Java and Python. Thirty days notice that can be
                    shortened. Lives in Pune and is fine with three office days a week.
                  </p>
                  <dl className="answers">
                    {ANSWERS.map((a) => (
                      <div key={a.q}>
                        <dt>{a.q}</dt>
                        <dd>{a.a}</dd>
                        <dd className="at">
                          <TimeButton at={a.at} label={a.hear} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>
              <div className="after2">
                <div data-pop>
                  <h3>The recording, with every answer marked</h3>
                  <p className="d">Press a time to hear that answer in her own words.</p>
                  <div className="wave" aria-hidden>
                    {WAVE.map((h, i) => (
                      <i key={i} className={i < 22 ? 'p' : undefined} style={{ height: `${h}%` }} />
                    ))}
                  </div>
                  <div className="seeks">
                    <TimeButton at={19.34} label="the notice period answer" />
                    <TimeButton at={45.73} label="the salary answer" />
                    <TimeButton at={66.99} label="the interview answer" />
                  </div>
                </div>
                <div data-pop>
                  <h3>Questions it can’t answer go to you</h3>
                  <blockquote>“Can I pick which three days?”</blockquote>
                  <p className="d">
                    Priya asked this at 0:29. HRVoice told her the hiring team would confirm, and passed the question to
                    you.
                  </p>
                </div>
              </div>
            </div>
          </section>

          <HowItWorks />
          <Products />

          <section className="sec pp" id="pricing" data-sec data-ground="paper" data-flip aria-labelledby="price-h">
            <div className="wrap">
              <h2 id="price-h" className="h2 center" data-words>
                Pay for calls that actually happen
              </h2>
              <div className="price">
                <div className="plain">
                  <div className="amt" data-pop>
                    <b>
                      ₹<span data-count-to="20">20</span>
                    </b>
                    <span>per completed call</span>
                  </div>
                  <p>
                    Plus 18% GST. You pay only when a candidate picks up and talks to HRVoice. Missed calls and test
                    calls in your browser are free, and there’s no fee per user or monthly minimum.
                  </p>
                  <ul className="incl">
                    {[
                      'The recording',
                      'The transcript',
                      'A summary',
                      'Answers to your questions',
                      'Meets all, Needs a look or Doesn’t meet',
                    ].map((item) => (
                      <li key={item}>
                        <Check aria-hidden strokeWidth={2.5} />
                        {item}
                      </li>
                    ))}
                  </ul>
                  <Link className="btn p" href={SIGNUP_HREF}>
                    Create account
                  </Link>
                </div>
                <PriceCalc />
              </div>
            </div>
          </section>

          <section className="sec dk" id="faq" data-sec data-ground="ink" aria-labelledby="faq-h">
            <div className="wrap faqgrid">
              <div>
                <h2 id="faq-h" className="h2" style={{ maxWidth: '12ch' }} data-words>
                  Questions HR teams ask
                </h2>
                <p className="lede">Can’t find yours? Ask us and we’ll answer it.</p>
                <OpenChatButton className="btn s link">Ask a question</OpenChatButton>
              </div>
              <div className="faq">
                {FAQ.map(({ question, answer }, i) => (
                  <FaqItem key={question} question={question} open={i === 0}>
                    {question === SAMPLE_QUESTION ? (
                      <>
                        {answer.replace(SAMPLE_SENTENCE, '')}{' '}
                        <button type="button" className="inline-link" data-hero-play>
                          Play the 83-second sample call
                        </button>{' '}
                        and judge for yourself.
                      </>
                    ) : (
                      answer
                    )}
                  </FaqItem>
                ))}
              </div>
            </div>
          </section>

          <section className="close dk" data-sec data-ground="ink" data-close aria-labelledby="close-h">
            <i className="close-glow" aria-hidden />
            <div className="wrap copy">
              <h2 id="close-h" className="h2 close-h" data-words>
                Start with one real job
              </h2>
              <p className="lede center" style={{ maxWidth: '46rem' }}>
                Add it today, hear a test call in your browser, and read your first answers this week.
              </p>
              <div className="ctas">
                <Link className="btn p" href={SIGNUP_HREF}>
                  Create account
                </Link>
                <HearSample />
              </div>
            </div>
            <Footer />
            <div className="word" aria-hidden>
              {WORDMARK}
            </div>
          </section>
        </div>
      </main>
      <LandingMotion />
    </div>
  );
}
