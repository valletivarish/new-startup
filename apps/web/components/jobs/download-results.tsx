'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { downloadJobResults } from '@/lib/api';
import { messageText, toUserMessage } from '@/lib/errors';

/** Saves the job's results as a spreadsheet file: each person, their call, fit and decision, and what they answered. */
export function DownloadResults({ jobId }: { jobId: string }) {
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const { blob, name } = await downloadJobResults(jobId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Saved ${name} to your downloads. Open it in Excel or Google Sheets.`);
    } catch (e) {
      toast.error(messageText(toUserMessage(e, 'download the results')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button variant="secondary" loading={busy} onClick={() => void download()}>
      <Download aria-hidden strokeWidth={1.5} />
      Download results
    </Button>
  );
}
