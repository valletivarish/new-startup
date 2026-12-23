'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { messageText, toUserMessage } from '@/lib/errors';
import { createTicket, listMyTickets } from '@/lib/support-api';

/** The one sentence about real calls, used on every screen that has to say it. */
export const REAL_CALLS_OFF = 'Real phone calls are not switched on for you yet. Practice calls work now.';
const SUBJECT = 'Switch on real calls';

/**
 * The sentence and the one button. The button makes a support ticket; once one is open (also after a
 * reload) it says so and cannot be pressed again.
 */
export function RealCallsOff({ className }: { className?: string }) {
  const qc = useQueryClient();
  const mine = useQuery({ queryKey: ['support', 'mine'], queryFn: listMyTickets });
  const ask = useMutation({
    mutationFn: () =>
      createTicket({
        channel: 'dashboard',
        subject: SUBJECT,
        body: 'Please switch on real calls for our company. We want HRVoice to phone people from the shared HRVoice number.',
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['support', 'mine'] }),
    onError: (e) => toast.error(messageText(toUserMessage(e, 'send your request'))),
  });
  const sent = ask.isSuccess || !!mine.data?.tickets.some((t) => t.subject === SUBJECT && t.status !== 'solved');
  return (
    <div className={className}>
      <p className="m-0 text-text-2">{REAL_CALLS_OFF}</p>
      {sent ? (
        <p className="m-0 mt-2 text-text">We have your request. We will email you.</p>
      ) : mine.isError ? null : (
        // Without permission to raise a ticket the list is refused too: nothing to press.
        <Button size="sm" variant="secondary" className="mt-2" loading={ask.isPending || mine.isLoading} onClick={() => ask.mutate()}>
          Ask us to switch on real calls
        </Button>
      )}
    </div>
  );
}
