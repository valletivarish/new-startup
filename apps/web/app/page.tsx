import type { Metadata } from 'next';
import { Landing } from '../components/landing/landing';
import { SiteChat } from '../components/site/chat';
import { StructuredData } from '../components/site/structured-data';
import { WORDMARK } from '../components/site/kit';
import { publicPage } from '../lib/seo';

const TITLE = `${WORDMARK} | AI screening calls to your job applicants`;
const DESCRIPTION =
  'Add a job, your must-ask questions and your requirements. HRVoice phones each candidate between 9 am and 8 pm IST and asks your questions in your order. You get the recording, the transcript and each candidate marked Meets all, Needs a look or Doesn’t meet.';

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
