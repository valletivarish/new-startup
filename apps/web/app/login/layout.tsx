import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { publicPage } from '../../lib/seo';

export const metadata: Metadata = publicPage({
  path: '/login',
  title: 'Sign in or create an account | HRVoice',
  description:
    'Sign in to HRVoice, or create an account and hear a test call in your browser before any candidate is called.',
});

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children;
}
