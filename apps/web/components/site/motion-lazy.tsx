'use client';

import dynamic from 'next/dynamic';
import { Idle } from '../layout/idle';

// The scroll motion (GSAP, about 110 KB) loads after the first paint; the page reads fine without it.
const SiteMotion = dynamic(() => import('./motion').then((m) => m.SiteMotion), { ssr: false });

export function SiteMotionLater() {
  return (
    <Idle>
      <SiteMotion />
    </Idle>
  );
}
