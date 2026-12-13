'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Trash2 } from 'lucide-react';
import { IconButton } from '../../components/ui/icon-button';
import { ConfirmDialog } from '../../components/ui/confirm';
import { messageText, toUserMessage } from '../../lib/errors';
import { deleteSampleJob } from '../../lib/api';
import { hiringPeopleQueryKey } from '../../lib/hiring-people';

export const DELETE_SAMPLE_LABEL = 'Delete the sample job';

/** A bin icon, then a question: removes the sample job, its person and the test calls made on it. */
export function DeleteSampleJob({ jobId }: { jobId: string }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const remove = useMutation({
    mutationFn: () => deleteSampleJob(jobId),
    onSuccess: () => {
      setOpen(false);
      toast.success('Sample job deleted.');
      void queryClient.invalidateQueries({ queryKey: hiringPeopleQueryKey });
    },
  });
  return (
    <>
      {/* relative: above the row's title link overlay, so this takes its own taps. */}
      <IconButton
        label={DELETE_SAMPLE_LABEL}
        variant="quiet"
        size="sm"
        className="relative"
        onClick={() => {
          remove.reset();
          setOpen(true);
        }}
      >
        <Trash2 strokeWidth={1.5} />
      </IconButton>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        tone="danger"
        title="Delete the sample job?"
        body="This removes the sample job, its sample person and the test calls you made on it. Your own jobs aren’t touched."
        confirmLabel={DELETE_SAMPLE_LABEL}
        cancelLabel="Keep it"
        busy={remove.isPending}
        error={remove.isError ? messageText(toUserMessage(remove.error, 'delete the sample job')) : undefined}
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}
