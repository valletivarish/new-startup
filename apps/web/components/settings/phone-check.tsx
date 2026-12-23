'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleCheck } from 'lucide-react';
import { PhoneField } from '@/components/PhoneField';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/state-tag';
import {
  confirmPhoneCheck,
  getPhoneCheck,
  startPhoneCheck,
} from '@/lib/api';
import { messageText, toUserMessage } from '@/lib/errors';
import { formatPhone } from '@/lib/format';
import { SettingsCard } from './sections';

const KEY = ['phone-check'] as const;
const AGAIN_AFTER_MS = 60_000;

/**
 * Proves the company's number is its own: HRVoice rings it and reads out a 6 digit code, the person types it
 * here. A confirmed number unlocks the free minutes, forwarding your own number to HRVoice, and test calls by phone.
 */
export function PhoneCheck({ canEdit }: { canEdit: boolean }) {
  const queryClient = useQueryClient();
  const check = useQuery({ queryKey: KEY, queryFn: getPhoneCheck, retry: false });
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  // When the call went out: the code box shows, and "Ring me again" waits a minute.
  const [rangAt, setRangAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  useEffect(() => {
    if (rangAt === null) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [rangAt]);

  const ring = useMutation({
    // After a reload the field is empty: the pending number is the one to ring again.
    mutationFn: () => startPhoneCheck(phone || check.data?.pending?.number || ''),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: KEY });
      setRangAt(Date.now());
      setNow(Date.now());
      setError(null);
      toast.success('Ringing now. Answer to hear your code.');
    },
    onError: (e) => setError(messageText(toUserMessage(e, 'ring this number'))),
  });
  const confirm = useMutation({
    mutationFn: () => confirmPhoneCheck(code.trim()),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: KEY });
      setRangAt(null);
      setChanging(false);
      setCode('');
      toast.success('Number confirmed.');
    },
    onError: (e) => setError(messageText(toUserMessage(e, 'check the code'))),
  });
  const title = 'Confirm your mobile number';
  const description =
    'HRVoice rings your number and reads out a code. Once it’s confirmed you get your free minutes, HRVoice can answer calls you forward from that number, and you can try a test call on your phone.';

  if (check.isPending) {
    return (
      <SettingsCard title={title} description={description}>
        <div aria-busy="true">
          <Skeleton className="h-6 w-40" />
          <span className="sr-only">Loading</span>
        </div>
      </SettingsCard>
    );
  }
  if (check.isError) {
    return (
      <SettingsCard title={title} description={description}>
        <p className="m-0 text-text-2">{messageText(toUserMessage(check.error, 'check your number'))}</p>
        <Button variant="secondary" size="sm" loading={check.isFetching} onClick={() => void check.refetch()}>
          Retry
        </Button>
      </SettingsCard>
    );
  }

  const state = check.data;
  // Nothing to do yet: the box stays hidden until it can be used.
  if (!state.canCall && !state.verified) return null;
  if (state.verified && state.number && !changing && rangAt === null) {
    return (
      <SettingsCard
        title={title}
        description={description}
        footer={
          canEdit && state.canCall ? (
            <Button type="button" variant="secondary" onClick={() => setChanging(true)}>
              Confirm a different number
            </Button>
          ) : null
        }
      >
        <StatusBadge tone="success" icon={CircleCheck}>
          Confirmed
        </StatusBadge>
        <p className="m-0 text-text-2">
          <span className="tabular-nums">{formatPhone(state.number)}</span> is confirmed. Changing the number means confirming the new one.
        </p>
      </SettingsCard>
    );
  }

  // A code can still be typed after a reload: the server remembers the call.
  const awaitingCode = rangAt !== null || state.pending !== null;
  const wait = rangAt === null ? 0 : Math.max(0, Math.ceil((AGAIN_AFTER_MS - (now - rangAt)) / 1000));
  function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!awaitingCode) {
      if (!phone) return void setError('Enter your mobile number.');
      ring.mutate();
    } else {
      if (!/^\d{6}$/.test(code.trim())) return void setError('Enter the 6 digit code you heard.');
      confirm.mutate();
    }
  }

  return (
    <SettingsCard
      title={title}
      description={description}
      onSubmit={canEdit ? submit : undefined}
      footer={
        canEdit ? (
          !awaitingCode ? (
            <Button type="submit" loading={ring.isPending}>
              Ring me with a code
            </Button>
          ) : (
            <>
              <Button type="submit" loading={confirm.isPending}>
                Confirm number
              </Button>
              <Button type="button" variant="secondary" disabled={wait > 0} loading={ring.isPending} onClick={() => ring.mutate()}>
                {wait > 0 ? `Ring me again in ${wait}s` : 'Ring me again'}
              </Button>
            </>
          )
        ) : null
      }
    >
      <Field label="Mobile number" hint="The number you want confirmed. It rings once with the code." error={!awaitingCode ? error : null}>
        <PhoneField value={phone} onChange={setPhone} disabled={!canEdit || awaitingCode} required />
      </Field>
      {awaitingCode ? (
        <Field label="The 6 digit code" hint="It works for 10 minutes." error={error}>
          <Input
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
              setError(null);
            }}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            className="tabular-nums"
          />
        </Field>
      ) : null}
      {!canEdit ? <p className="m-0 text-text-2">Ask an owner or administrator to confirm the number.</p> : null}
    </SettingsCard>
  );
}
