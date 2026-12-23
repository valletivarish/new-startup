import type { Metadata } from 'next';
import { Landing } from '../components/landing/landing';
import { SiteChat } from '../components/site/chat';
import { StructuredData } from '../components/site/structured-data';
import { WORDMARK } from '../components/site/kit';
import { publicPage } from '../lib/seo';

const TITLE = `${WORDMARK} | Automate your business phone calls`;
const DESCRIPTION =
  'HRVoice makes the calls your team repeats every day, for hiring, appointments, orders, enquiries and feedback. It gets the answers and hands them to your team.';

export const metadata: Metadata = publicPage({
  path: '/',
  title: TITLE,
  description: DESCRIPTION,
});

/*
  The website's home page: the landing (components/landing), the page's helper chat and the
  search engines' structured data. The sample call plays inside the hero's call card.
*/
export default function HomePage() {
  return (
    // .site carries the chat's colours and keeps the page behind an overscroll dark.
    <div className="site">
      <StructuredData />
      <Landing />
      <SiteChat />
    </div>
  );
}
