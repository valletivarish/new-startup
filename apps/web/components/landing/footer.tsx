import Link from 'next/link';
import { OpenChatButton } from '../site/chat';
import { CONTACT } from '../site/contact';
import { SECTIONS, SIGN_IN_HREF, SIGNUP_HREF, WORDMARK } from '../site/kit';
import { POLICY_READY } from '../site/legal/ready';

export function Logo() {
  return (
    <svg width="26" height="22" viewBox="0 0 26 22" aria-hidden fill="currentColor">
      <rect x="0" y="8" width="3" height="6" rx="1.5" />
      <rect x="5.5" y="4" width="3" height="14" rx="1.5" />
      <rect x="11.5" y="0" width="3" height="22" rx="1.5" />
      <rect x="17.5" y="4" width="3" height="14" rx="1.5" />
      <rect x="23" y="8" width="3" height="6" rx="1.5" />
    </svg>
  );
}

/** The footer panel: what HRVoice is, the page's sections, the account links and the legal line. */
export function Footer() {
  const legal = [
    POLICY_READY && CONTACT.privacy ? { href: CONTACT.privacy, label: 'Privacy' } : null,
    POLICY_READY && CONTACT.terms ? { href: CONTACT.terms, label: 'Terms' } : null,
  ].filter((l) => l !== null);
  return (
    <div className="wrap">
      <footer className="foot">
        <div className="about">
          <Link className="logo" href="/">
            <Logo />
            {WORDMARK}
          </Link>
          <p>
            Phones your job applicants, asks your questions and sends you the answers and the recording. Made in India.
          </p>
        </div>
        <nav aria-label="On this page">
          <h2>On this page</h2>
          <ul>
            {SECTIONS.map((s) => (
              <li key={s.href}>
                <a href={s.href}>{s.label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <nav aria-label="Account">
          <h2>Account</h2>
          <ul>
            <li>
              <Link href={SIGNUP_HREF}>Create account</Link>
            </li>
            <li>
              <Link href={SIGN_IN_HREF}>Sign in</Link>
            </li>
            <li>
              <Link href="/developers">Developers</Link>
            </li>
            <li>
              <OpenChatButton tab="person">Contact support</OpenChatButton>
            </li>
          </ul>
        </nav>
        <div className="legal">
          <span>
            © {new Date().getFullYear()} {CONTACT.company ?? WORDMARK}
            {legal.map((l) => (
              <Link key={l.href} href={l.href}>
                {l.label}
              </Link>
            ))}
          </span>
          <span>Calls go out between 9 am and 8 pm IST.</span>
        </div>
      </footer>
    </div>
  );
}
