import { SITE } from '../../lib/seo';
import { FAQ } from './faq';
import { WORDMARK } from './kit';

/**
 * What search engines read about the home page, built from what the page already says: the
 * company name and logo, the product with the price shown on the page (₹20 per completed call,
 * plus GST), and the FAQ's own questions and answers. Nothing here is not on the page.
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
        'HRVoice phones each candidate between 9 am and 8 pm IST and asks your questions in your order. You get the recording, the transcript and each candidate marked Meets all, Needs a look or Doesn’t meet.',
      offers: {
        '@type': 'Offer',
        price: '20',
        priceCurrency: 'INR',
        description: 'Per completed call, plus 18% GST. Calls that don’t connect and test calls in your browser cost nothing.',
      },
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
