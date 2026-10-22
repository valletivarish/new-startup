import type { Metadata } from 'next';
import { WORDMARK } from '../../components/site/kit';
import { publicPage } from '../../lib/seo';
import { LegalPage } from '../../components/site/legal/legal-page';
import { PRIVACY } from '../../components/site/legal/privacy';
import { POLICY_READY } from '../../components/site/legal/ready';

const TITLE = `${PRIVACY.title} | ${WORDMARK}`;

// Not indexed until the founder's details are filled in.
export const metadata: Metadata = {
  ...publicPage({ path: '/privacy', title: TITLE, description: PRIVACY.description }),
  ...(POLICY_READY ? {} : { robots: { index: false, follow: false } }),
};

export default function Page() {
  return <LegalPage doc={PRIVACY} />;
}
