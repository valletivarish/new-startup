'use client';

import dynamic from 'next/dynamic';

/** The demo is far down the page: its code loads after the first screen, in a box as tall as it is. */
export const LiveDemo = dynamic(() => import('./live-demo').then((m) => m.LiveDemo), {
  ssr: false,
  loading: () => <div aria-hidden className="trycall min-h-[58rem] lg:min-h-[36rem]" />,
});
