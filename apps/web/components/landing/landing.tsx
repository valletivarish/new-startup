import localFont from 'next/font/local';
import Link from 'next/link';
import { ArrowRight, Pause, Play } from 'lucide-react';
import { OpenChatButton } from '../site/chat';
import { FAQ } from '../site/faq';
import { HEADER_LINKS, SIGN_IN_HREF, SIGNUP_HREF, WORDMARK } from '../site/kit';
import { SiteMenu } from '../site/menu';
import { clock, DURATION } from '../site/sample-call-timeline';
import { SAMPLE_CALL } from '../site/sample-data';
import { ANSWERS, PEOPLE, SOURCES, WAVE } from './landing-data';
import { FaqItem } from './bits';
import { CallDemo } from './call-demo';
import { Footer, Logo } from './footer';
import { HowItWorks } from './how-it-works';
import { LandingMotion } from './landing-motion';
import { LiveDemo } from './live-demo-lazy';
import { HeroTalk } from './hero-talk';
import { Pricing } from './pricing';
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
      Play the sample call <span className="muted">{clock(DURATION)}</span>
    </button>
  );
}

function TimeButton({ at, label, name }: { at: number; label?: string; name?: string }) {
  return (
    <button
      type="button"
      className="tc"
      data-seek={at}
      aria-label={label ? `Hear ${label} at ${clock(at)}` : undefined}
    >
      <Play aria-hidden fill="currentColor" />
      {name ? `${name} ` : ''}
      {clock(at)}
    </button>
  );
}

const PRE_PAINT = `(function(d){if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;d.classList.add('lp-pre');var s=false;try{s=sessionStorage.getItem('nx-intro2')==='1'}catch(e){}if(!s&&!/[?&]noloader/.test(location.search))d.classList.add('lp-show-loader');setTimeout(function(){d.classList.remove('lp-pre','lp-show-loader')},4000)})(document.documentElement)`;

const SAMPLE_QUESTION = 'What does the call actually sound like?';
const SAMPLE_SENTENCE = ' Play the sample call and judge for yourself.';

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
            {/* one marker glides to the link under the pointer, and rests on the section being read */}
            <li className="glide" role="presentation" data-nav-glide />
            {HEADER_LINKS.map((l) => {
              // the label rolls up and a copy rolls in from below
              const label = (
                <span className="roll" data-text={l.label}>
                  <span>{l.label}</span>
                </span>
              );
              return <li key={l.href}>{l.href.startsWith('/') ? <Link href={l.href}>{label}</Link> : <a href={l.href}>{label}</a>}</li>;
            })}
          </ul>
          <Link className="in" href={SIGN_IN_HREF}>
            Sign in
          </Link>
          <Link className="btn p go" href={SIGNUP_HREF}>
            Create account
            <span className="arr" aria-hidden>
              <ArrowRight strokeWidth={2} />
              <ArrowRight strokeWidth={2} />
            </span>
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
              Good applicants take another offer and customers go elsewhere when nobody calls them in time. HRVoice makes
              those calls for you and brings your team the answers, so nobody spends the day on the phone.
            </p>
            <div className="ctas">
              <Link className="btn p" href={SIGNUP_HREF} data-in="cta" data-magnet>
                Create account
              </Link>
              <HeroTalk />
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
            <div className="shead">
              <h2 id="product-h" className="h2" data-words>
                Know who is worth an interview before you pick up the phone
              </h2>
              <p className="lede">
                In a minute and a half you know Varun’s experience, his notice period and the salary he wants. Nobody on
                your team had to ring him, wait for him to pick up, or write anything down.
              </p>
            </div>
            <CallDemo />
          </section>

          <section className="sec pp" id="try" data-sec data-ground="paper" data-flip aria-labelledby="try-h">
            <div className="wrap">
              <div className="shead" style={{ marginBottom: 48 }}>
                <h2 id="try-h" className="h2" data-words>
                  See what you would know after every first call
                </h2>
                <p className="lede">
                  Play the applicant for two minutes: introduce yourself and answer its questions. Then you see what your
                  hiring team would have in front of it, without having called anyone.
                </p>
              </div>
              <LiveDemo />
            </div>
          </section>

          <section className="sec dk" data-sec data-ground="ink" aria-labelledby="sources-h">
            <div className="wrap">
              <h2 id="sources-h" className="h2" data-words>
                Nobody waits until your team has time to call
              </h2>
              <p className="lede" style={{ maxWidth: '50rem' }}>
                However people reach you, they can get a call without anyone on your team finding the time to make it.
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
                    {/* A slice of what each way looks like in the app, like the steps further down. */}
                    <div className="mini" aria-hidden>
                      {s.rows.map(([Icon, label, tag]) => (
                        <div className="r" key={label}>
                          <Icon strokeWidth={1.5} />
                          {label}
                          <span className="tag">{tag}</span>
                        </div>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section className="sec pp" id="after" data-sec data-ground="paper" data-flip aria-labelledby="after-h">
            <div className="wrap">
              <h2 id="after-h" className="h2" data-words>
                Your team knows what to do after every call
              </h2>
              <p className="lede" style={{ maxWidth: '46rem' }}>
                You open the list and see who fits what you asked for, what they said and what they want to know. The
                decision is always yours: HRVoice never rejects anyone.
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
                  <p className="sumtxt">
                    Four years with Java and Spring Boot, the last two on payments microservices with Kafka. Thirty
                    days notice, earlier if needed. Lives in Pune and is fine with three office days a week.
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
                  <h3>Never argue about what was said</h3>
                  <p className="d">Every answer is one press away in the recording, in his own words.</p>
                  <div className="wave" aria-hidden>
                    {WAVE.map((h, i) => (
                      <i key={i} className={i < 22 ? 'p' : undefined} style={{ height: `${h}%` }} />
                    ))}
                  </div>
                  <div className="seeks">
                    <TimeButton at={34.79} label="the notice period answer" name="Notice" />
                    <TimeButton at={50.90} label="the salary answer" name="Salary" />
                    <TimeButton at={70.56} label="the interview answer" name="Interview" />
                  </div>
                </div>
                <div data-pop>
                  <h3>Nobody has to ring back with an answer</h3>
                  <blockquote>“Is the first round online?”</blockquote>
                  <p className="d">
                    Varun asked this, and HRVoice told him what to expect on the same call. When it doesn’t know, it
                    says so and passes the question to your team.
                  </p>
                </div>
              </div>
            </div>
          </section>

          <HowItWorks />
          <Products />

          <Pricing />

          <section className="sec dk" id="faq" data-sec data-ground="ink" aria-labelledby="faq-h">
            <div className="wrap faqgrid">
              <div>
                <h2 id="faq-h" className="h2" style={{ maxWidth: '12ch' }} data-words>
                  Questions businesses ask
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
                          Play the sample call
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
                Hand over one kind of call first
              </h2>
              <p className="lede center" style={{ maxWidth: '46rem' }}>
                Pick the call your team makes most. Hear it in your browser today, and switch it on when it sounds
                right to you.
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
