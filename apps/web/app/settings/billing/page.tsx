'use client';

import { BillingSection } from '@/components/settings/billing';
import { useSettings } from '../use-settings';

export default function BillingSettingsPage() {
  const { profile } = useSettings();
  if (!profile) return null;
  return <BillingSection />;
}
