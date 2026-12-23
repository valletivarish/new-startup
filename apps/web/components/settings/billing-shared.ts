import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { messageText, toUserMessage } from '@/lib/errors';
import { day } from './billing-format';

export const DAY = 86_400_000;
const IST = 330 * 60_000;

/** The last day something works, from the moment it stops (midnight India time). */
export const lastDay = (endsAt: string) => day(new Date(Date.parse(endsAt) - 1));
export const minutes = (n: number) => `${n.toLocaleString('en-IN', { maximumFractionDigits: 1 })} ${Math.abs(n) === 1 ? 'minute' : 'minutes'}`;
export const months = (n: number) => `${n} ${n === 1 ? 'month' : 'months'}`;

/** Today's date in India, as YYYY-MM-DD, moved by `plus` days. */
export function istDate(now: number, plus = 0): string {
  return new Date(now + IST + plus * DAY).toISOString().slice(0, 10);
}

/** The last day a membership of `term` months bought now would work: from `startsAt` (a renewal) or today. */
export function purchaseLastDay(now: number, term: number, cycleDays: number, startsAt: string | null): string {
  if (startsAt) return day(new Date(Date.parse(startsAt) + term * cycleDays * DAY - 1));
  return day(new Date(Date.parse(`${istDate(now)}T00:00:00Z`) - IST + term * cycleDays * DAY - 1));
}

/** The sentence a buyer accepts before paying. */
export const nonRefundable = (endsOn: string) =>
  `Non-refundable. You can cancel any time; your membership keeps working until ${endsOn}, and it won’t renew.`;

export function useBillingAction<T>(fn: (input: T) => Promise<unknown>, what: string, done?: (input: T) => string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (_r, input) => {
      void queryClient.invalidateQueries({ queryKey: ['billing'] });
      if (done) toast.success(done(input));
    },
    onError: (e) => toast.error(messageText(toUserMessage(e, what))),
  });
}

