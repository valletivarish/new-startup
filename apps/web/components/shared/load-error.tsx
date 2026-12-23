'use client';

import { ErrorState } from '@/components/ui/error-state';
import { toUserMessage } from '@/lib/errors';
import { useOnline } from '@/lib/use-online';

/** A load that failed, in the words every screen uses, with a retry. */
export function LoadError({ error, context, onRetry, retrying }: { error: unknown; context: string; onRetry: () => void; retrying: boolean }) {
  const online = useOnline();
  if (!online) return <ErrorState variant="offline" onRetry={onRetry} retrying={retrying} />;
  const message = toUserMessage(error, context);
  return <ErrorState title={message.title} cause={message.detail} onRetry={onRetry} retrying={retrying} />;
}
