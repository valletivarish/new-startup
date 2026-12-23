'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { VoicePicker } from '@/components/voice/voice-picker';
import { getOrganizationSettings, updateOrganizationSettings, VOICE_LABEL } from '@/lib/api';
import type { VoicePersona } from '@/lib/voices';
import { messageText, toUserMessage } from '@/lib/errors';
import { SettingsCard } from './sections';

/** The voice a new job starts with. Each job can still choose its own in Set up. */
export function DefaultVoice({ canEdit }: { canEdit: boolean }) {
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ['organization-settings'], queryFn: getOrganizationSettings });
  const [busy, setBusy] = useState(false);

  async function choose(defaultVoice: VoicePersona) {
    if (!canEdit || busy || defaultVoice === settings.data?.defaultVoice) return;
    setBusy(true);
    try {
      queryClient.setQueryData(['organization-settings'], await updateOrganizationSettings({ defaultVoice }));
      toast.success(`New jobs will use ${VOICE_LABEL[defaultVoice]}.`);
    } catch (e) {
      toast.error(messageText(toUserMessage(e, 'change the default voice')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      title="Voice"
      description="The voice new jobs start with. Each job can choose its own."
    >
      {settings.isError ? (
        <p className="m-0 text-text-2">Couldn’t load the default voice. Reload the page to try again.</p>
      ) : settings.data ? (
        <details>
          <summary className="cursor-pointer text-body text-text">
            <span className="font-medium">{VOICE_LABEL[settings.data.defaultVoice]}</span>
            <span className="text-text-2"> · Choose a voice</span>
          </summary>
          <div className="mt-4">
            <VoicePicker value={settings.data.defaultVoice} onChange={(v) => void choose(v)} disabled={!canEdit || busy} />
          </div>
        </details>
      ) : (
        <p className="m-0 text-text-2">Loading…</p>
      )}
    </SettingsCard>
  );
}
