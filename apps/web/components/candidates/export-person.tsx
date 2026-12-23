'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { downloadCandidateExport } from '@/lib/api';
import { messageText, toUserMessage } from '@/lib/errors';

/** Saves everything kept about one person (details, and each call's summary, answers, fit and transcript) as a file. */
export function ExportPerson({ candidateId, name }: { candidateId: string; name: string }) {
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const url = URL.createObjectURL(await downloadCandidateExport(candidateId));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${name.trim().replace(/[^\p{L}\p{N}]+/gu, '-') || 'person'}-export.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(messageText(toUserMessage(e, 'export this person')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" variant="secondary" size="sm" loading={busy} onClick={() => void download()}>
      <Download aria-hidden strokeWidth={1.5} />
      Export
    </Button>
  );
}
