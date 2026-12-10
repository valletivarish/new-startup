'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Segmented } from '@/components/ui/segmented';
import { getOrganizationSettings, updateOrganizationSettings, VOICE_LABEL } from '@/lib/api';
import type { VoicePersona } from '@/app/admin/costs-api';
import { messageText, toUserMessage } from '@/lib/errors';
import { SettingsCard } from './sections';

const OPTIONS = (Object.keys(VOICE_LABEL) as VoicePersona[]).map((value) => ({ value, label: VOICE_LABEL[value] }));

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
      toast.success(`New jobs will use the ${VOICE_LABEL[defaultVoice].toLowerCase()} voice.`);
    } catch (e) {
      toast.error(messageText(toUserMessage(e, 'change the default voice')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      title="Default voice for new jobs"
      description="The voice candidates hear. Jobs you already made keep theirs, and each job can choose its own in Set up."
    >
      {settings.isError ? (
        <p className="m-0 text-text-2">Couldn’t load the default voice. Reload the page to try again.</p>
      ) : settings.data ? (
        <Segmented label="Default voice" options={OPTIONS} value={settings.data.defaultVoice} onValueChange={(v) => void choose(v)} />
      ) : (
        <p className="m-0 text-text-2">Loading…</p>
      )}
    </SettingsCard>
  );
}
