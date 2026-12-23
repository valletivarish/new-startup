'use client';

import { ConnectionsView } from '@/components/connections/connections-view';
import { useSettings } from '../use-settings';

export default function ConnectionsSettingsPage() {
  const { profile, can } = useSettings();
  return profile ? <ConnectionsView can={can} /> : null;
}
