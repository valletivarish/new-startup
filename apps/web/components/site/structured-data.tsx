import { SITE } from '../../lib/seo';
import { FAQ } from './faq';
import { PLANS } from './pricing-math';
import { WORDMARK } from './kit';

/**
 * What search engines read about the home page, built from what the page already says: the
 * company name and logo, the product with the plans shown on the page (monthly minutes, plus GST), and the FAQ's own questions and answers. Nothing here is not on the page.
 */
export function StructuredData() {
  const data = [
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: WORDMARK,
      url: SITE,
      logo: `${SITE}/icons/icon-512.png`,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: WORDMARK,
      url: SITE,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      description:
        'HRVoice makes the calls your team repeats every day, for hiring, appointments, orders, enquiries and feedback, in the calling hours you set. You get the answers, a summary, the recording and the transcript of each call.',
      offers: PLANS.map((plan) => ({
        '@type': 'Offer',
        name: plan.label,
        price: String(plan.price),
        priceCurrency: 'INR',
        description: `${plan.minutes.toLocaleString('en-IN')} call minutes every 30 days.`,
      })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: FAQ.map(({ question, answer }) => ({
        '@type': 'Question',
        name: question,
        acceptedAnswer: { '@type': 'Answer', text: answer },
      })),
    },
  ];
  return (
    <script
      type="application/ld+json"
      // Escaping "<" keeps any text from closing the tag early.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  );
}
