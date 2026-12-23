'use client';

import { IncomingCalls } from '@/components/settings/incoming-calls';
import { ReceptionistSection } from '@/components/settings/receptionist';
import { useSettings } from '../use-settings';

export default function IncomingCallsSettingsPage() {
  const { profile, can } = useSettings();
  if (!profile) return null;
  return (
    <div className="space-y-4">
      <ReceptionistSection canEdit={can('organization.update')} />
      {can('organization.read') ? <IncomingCalls canEdit={can('organization.update')} /> : null}
    </div>
  );
}
