'use client';

import { DoNotCall } from '@/components/settings/do-not-call';
import { useSettings } from '../use-settings';

export default function DoNotCallSettingsPage() {
  const { profile, can } = useSettings();
  if (!profile) return null;
  return <DoNotCall canEdit={can('contacts.update')} canSearch={can('candidates.read_pii')} />;
}
