'use client';

import { AutoAdvance, CallingNumber } from '@/components/settings/sections';
import { CallAgain } from '@/components/settings/call-again';
import { CallingHours } from '@/components/settings/calling-hours';
import { DefaultVoice } from '@/components/settings/default-voice';
import { KeepRecordings } from '@/components/settings/keep-recordings';
import { PhoneCheck } from '@/components/settings/phone-check';
import { WhoAnswers } from '@/components/calling/who-answers';
import { useSettings } from '../use-settings';

/** Hours first, then the voice, then the numbers. */
export default function CallingSettingsPage() {
  const { profile, can } = useSettings();
  if (!profile) return null;
  const read = can('organization.read');
  const edit = can('organization.update');
  return (
    <div className="space-y-4">
      {read ? <CallingHours canEdit={edit} /> : null}
      {read ? <CallAgain canEdit={edit} /> : null}
      {read ? <DefaultVoice canEdit={edit} /> : null}
      {read ? <AutoAdvance canEdit={edit} /> : null}
      {read ? <KeepRecordings canEdit={edit} /> : null}
      {can('calls.initiate') || can('agents.test') ? <CallingNumber /> : null}
      {can('agents.read') ? <WhoAnswers canEdit={can('agents.update')} /> : null}
      {read ? <PhoneCheck canEdit={edit} /> : null}
    </div>
  );
}
