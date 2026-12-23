'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/notice';
import { followUpSentence } from '@/lib/follow-up';
import type { FollowUp } from '@/lib/api';

/** What HRVoice will do next for this person and why, with a way to stop it. */
export function FollowUpNotice({ followUp, onCancel }: { followUp: FollowUp; onCancel?: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Alert
      kind="info"
      action={
        onCancel ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={busy}
            onClick={() => {
              setBusy(true);
              void Promise.resolve(onCancel()).finally(() => setBusy(false));
            }}
          >
            Cancel this call
          </Button>
        ) : undefined
      }
    >
      {followUpSentence(followUp)}
    </Alert>
  );
}
