'use client';

/** The small "Follow up" part of a call: flag it, leave a note, give it to a teammate, mark it reviewed. Who did it, and when. */

import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { StatusBadge } from '@/components/ui/state-tag';
import { toUserMessage } from '@/lib/errors';
import { formatWhen, INDIA_TIME } from '@/lib/format';
import { callsKey, putReview, type CallDetail, type ReviewChange } from './api';
import { useAssignees } from './assignees';

export function FollowUp({ d }: { d: CallDetail }) {
  const queryClient = useQueryClient();
  const assignees = useAssignees();
  const review = d.review;
  const [note, setNote] = useState(review?.note ?? '');
  useEffect(() => setNote(review?.note ?? ''), [review?.note]);
  const save = useMutation({
    mutationFn: (change: ReviewChange) => putReview(d.id, change),
    // The list may now leave or join "Needs you", so every list asks again.
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: callsKey }),
  });
  const run = (change: ReviewChange) => save.mutate(change);
  const assignee = review?.assignee ?? null;
  // The person it is given to stays in the choices even when the team list is not available to this role.
  const options = assignee && !assignees.some((a) => a.id === assignee.id) ? [...assignees, assignee] : assignees;
  const noteChanged = note.trim() !== (review?.note ?? '');

  return (
    <section aria-labelledby="follow-h" className="grid gap-3 rounded-card-sm border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="follow-h" className="m-0 text-label font-medium text-text">
          Follow up on this call
        </h3>
        {review?.reviewedAt ? <StatusBadge tone="success">Reviewed</StatusBadge> : d.needsPerson ? <StatusBadge tone="warning">Needs you</StatusBadge> : null}
      </div>
      <Checkbox label="Mark this call for follow-up" checked={review?.flagged ?? false} disabled={save.isPending} onChange={(e) => run({ flagged: e.target.checked })} />
      {options.length > 1 ? (
      <label className="grid gap-1 text-meta text-text-3">
        Who is following up
        <Select value={assignee?.id ?? ''} disabled={save.isPending} onChange={(e) => run({ assigneeUserId: e.target.value || null })}>
          <option value="">No one yet</option>
          {options.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      </label>
      ) : null}
      <label className="grid gap-1 text-meta text-text-3">
        Note
        <Textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" disabled={!noteChanged || save.isPending} onClick={() => run({ note: note.trim() || null })}>
          Save note
        </Button>
        {review?.reviewedAt ? (
          <Button variant="tertiary" size="sm" disabled={save.isPending} onClick={() => run({ reviewed: false })}>
            Reopen
          </Button>
        ) : (
          <Button size="sm" loading={save.isPending && save.variables?.reviewed === true} disabled={save.isPending} onClick={() => run({ reviewed: true })}>
            Mark reviewed
          </Button>
        )}
      </div>
      {review?.reviewedAt ? (
        <p className="m-0 text-meta text-text-3">
          Reviewed{review.reviewedBy ? ` by ${review.reviewedBy.name}` : ''}, {formatWhen(review.reviewedAt, new Date(), INDIA_TIME)}.
        </p>
      ) : null}
      {save.isError ? <Alert kind="error" title={toUserMessage(save.error, 'save this').detail} /> : null}
    </section>
  );
}
