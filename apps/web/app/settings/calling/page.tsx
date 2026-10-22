'use client';

import { AutoAdvance, CallingNumber } from '@/components/settings/sections';
import { DefaultVoice } from '@/components/settings/default-voice';
import { useSettings } from '../use-settings';

export default function CallingSettingsPage() {
  const { profile, can } = useSettings();
  if (!profile) return null;
  return (
    <div className="space-y-4">
      <CallingNumber canTest={can('calls.initiate') || can('agents.test')} />
      {can('organization.read') ? <DefaultVoice canEdit={can('organization.update')} /> : null}
      {can('organization.read') ? <AutoAdvance canEdit={can('organization.update')} /> : null}
    </div>
  );
}
