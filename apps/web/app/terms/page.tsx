import type { Metadata } from 'next';
import { WORDMARK } from '../../components/site/kit';
import { publicPage } from '../../lib/seo';
import { LegalPage } from '../../components/site/legal/legal-page';
import { POLICY_READY } from '../../components/site/legal/ready';
import { TERMS } from '../../components/site/legal/terms';

const TITLE = `${TERMS.title} | ${WORDMARK}`;

// Not indexed until the founder's details are filled in.
export const metadata: Metadata = {
  ...publicPage({ path: '/terms', title: TITLE, description: TERMS.description }),
  ...(POLICY_READY ? {} : { robots: { index: false, follow: false } }),
};

export default function Page() {
  return <LegalPage doc={TERMS} />;
}
