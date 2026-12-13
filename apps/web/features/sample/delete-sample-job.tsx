'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ConfirmDialog } from '../../components/ui/confirm';
import { messageText, toUserMessage } from '../../lib/errors';
import { deleteSampleJob } from '../../lib/api';
import { hiringPeopleQueryKey } from '../../lib/hiring-people';

export const DELETE_SAMPLE_LABEL = 'Delete the sample job';

/** One tap, then a question: removes the sample job, its person and the test calls made on it. */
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
      <button
        type="button"
        onClick={() => {
          remove.reset();
          setOpen(true);
        }}
        className="relative inline-flex min-h-8 items-center whitespace-nowrap text-meta [@media(pointer:coarse)]:min-h-11 text-text-2 underline decoration-[color-mix(in_srgb,currentColor_35%,transparent)] underline-offset-4 hover:text-text hover:decoration-current"
      >
        {DELETE_SAMPLE_LABEL}
      </button>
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
