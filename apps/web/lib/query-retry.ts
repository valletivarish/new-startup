import { isRetryable } from './errors';

/** One quick retry for no-connection and 5xx; a 4xx won't change by asking again. */
export const queryRetry = (failureCount: number, error: unknown) => failureCount < 1 && isRetryable(error);
export const queryRetryDelay = () => 400;
