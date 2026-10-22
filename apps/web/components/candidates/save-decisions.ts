import { toast } from 'sonner';
import { toastUndo } from '@/components/ui/toaster';
import { bulkUpdateJobCandidateStatus, type CandidateStage } from '@/lib/api';
import { toUserMessage } from '@/lib/errors';

export type Decision = {
  candidateId: string;
  status: CandidateStage;
  previous: CandidateStage;
  name: string;
};

/**
 * Saves decisions with an Undo toast, for the job's board and for a person's own page. `show`
 * puts the rows (and any counts) in the decided state, or back as they were. False when the
 * decision didn't save: the rows go back and the toast says so.
 */
export async function saveDecisions({
  jobId,
  updates,
  message,
  reason,
  toasterId,
  show,
  onSaved,
  onUndoFailed,
}: {
  jobId: string;
  updates: Decision[];
  message: string;
  reason?: string;
  toasterId?: string;
  show: (state: 'decided' | 'previous') => void;
  /** After a decision or its undo lands. */
  onSaved: () => void;
  /** The undo didn't save, so the decision still stands on the server: show it again. */
  onUndoFailed: () => void;
}): Promise<boolean> {
  show('decided');
  try {
    await bulkUpdateJobCandidateStatus(
      jobId,
      updates.map((u) => ({ candidateId: u.candidateId, status: u.status })),
      reason,
    );
  } catch (e) {
    show('previous');
    const m = toUserMessage(e, 'save that decision');
    toast.error(m.title, { description: m.detail, toasterId });
    return false;
  }
  onSaved();
  toastUndo(
    message,
    () => {
      void (async () => {
        show('previous');
        try {
          await bulkUpdateJobCandidateStatus(
            jobId,
            updates.map((u) => ({ candidateId: u.candidateId, status: u.previous })),
            'Undone',
          );
          toast.success('Change undone', { toasterId });
          onSaved();
        } catch {
          onUndoFailed();
          toast.error('Couldn’t undo that', { description: 'Refresh the page, then try again.', toasterId });
        }
      })();
    },
    { toasterId },
  );
  return true;
}
