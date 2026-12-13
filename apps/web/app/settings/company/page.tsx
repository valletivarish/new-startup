'use client';

import { WorkspaceName } from '@/components/settings/sections';
import { useSettings } from '../use-settings';

export default function CompanySettingsPage() {
  const { profile, can } = useSettings();
  if (!profile) return null;
  return <WorkspaceName profile={profile} canRename={can('organization.update')} />;
}
