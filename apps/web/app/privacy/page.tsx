import type { Metadata } from 'next';
import { WORDMARK } from '../../components/site/kit';
import { LegalPage } from '../../components/site/legal/legal-page';
import { PRIVACY } from '../../components/site/legal/privacy';
import { POLICY_READY } from '../../components/site/legal/ready';

const SITE = process.env.NEXT_PUBLIC_SITE_URL || 'https://nexstopp.com';
const TITLE = `${PRIVACY.title} | ${WORDMARK}`;

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { absolute: TITLE },
  description: PRIVACY.description,
  alternates: { canonical: '/privacy' },
  // Not indexed until the founder's details are filled in.
  robots: POLICY_READY ? undefined : { index: false, follow: false },
};

export default function Page() {
  return <LegalPage doc={PRIVACY} />;
}
