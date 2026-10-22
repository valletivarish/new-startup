'use client';

import { useEffect } from 'react';
import { toast } from 'sonner';
import { MOVED_NOTE } from '@/lib/redirects';

/**
 * Old links land on the page that replaced them with `?moved=<old page>`. Say so once, then take
 * the marker out of the address so a reload or a shared link doesn't repeat it.
 */
export function MovedNote() {
  useEffect(() => {
    const url = new URL(window.location.href);
    const key = url.searchParams.get('moved');
    if (key === null) return;
    url.searchParams.delete('moved');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    const text = MOVED_NOTE[key];
    if (text) toast(text);
  }, []);
  return null;
}
