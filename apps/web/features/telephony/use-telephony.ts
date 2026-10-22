import { useQuery } from '@tanstack/react-query';
import { getTelephonyStatus } from '../../lib/api';

export const telephonyQueryKey = ['telephony-status'] as const;

/**
 * The workspace's calling number status: one cached request for every screen that shows it
 * (Settings, Home, the job board). Pass `enabled: false` for people who may not check it.
 * Whether one JOB can place a real call is `useJobReadiness`, not this.
 */
export function useTelephony({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: telephonyQueryKey, queryFn: getTelephonyStatus, enabled });
}
