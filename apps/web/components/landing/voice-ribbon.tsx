'use client';

import { useEffect, useRef } from 'react';
import { createRibbon } from './motion/ribbon';

export type RibbonMode = 'rest' | 'ringing' | 'live' | 'over';

/** How far the threads are spread: gathered into one line while it rings, silk once somebody talks. */
const SPREAD: Record<RibbonMode, number> = { rest: 1, ringing: 0.04, live: 1, over: 0.3 };

/**
 * The hero's silk ribbon as the picture of a live call. It gathers into one line that shivers like a ringing phone,
 * opens when the call connects, then moves with the voices: violet while HRVoice speaks, paper while the visitor does.
 * Under reduced motion it is a still picture; what is happening is also written beside it.
 */
export function VoiceRibbon({ mode, speaking, levels }: { mode: RibbonMode; speaking: boolean; levels: () => { agent: number; you: number } }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const now = useRef({ mode, speaking, levels });
  now.current = { mode, speaking, levels };

  useEffect(() => {
    if (!box.current || !canvas.current) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let ring = 0;
    let voice = 0; // rises at once with a voice and falls slowly, so a word is one swell and not a flicker
    const ribbon = createRibbon({
      canvas: canvas.current,
      hero: box.current,
      stage: box.current,
      band: true,
      finePointer: window.matchMedia('(pointer: fine)').matches,
      audioLevel: () => {
        const { mode: m, speaking: s, levels: l } = now.current;
        if (m === 'rest') return null; // breathes with the sample call
        if (m === 'ringing') return ring % 2.4 < 0.4 || (ring % 2.4 > 0.6 && ring % 2.4 < 1) ? 0.5 : 0;
        if (m === 'over') return 0;
        const { agent, you } = l();
        voice = Math.max(voice * 0.94, s ? agent : you);
        return voice;
      },
      onFrame: (S, dt) => {
        ring = now.current.mode === 'ringing' ? ring + dt : 0;
        const ease = 1 - Math.exp(-dt * 5);
        S.fan += (SPREAD[now.current.mode] - S.fan) * ease;
        S.tint += ((now.current.mode === 'live' && now.current.speaking ? 0.85 : 0) - S.tint) * ease;
      },
    });
    ribbon.S.frozen = reduce;
    if (reduce) {
      ribbon.S.t = 6;
      ribbon.S.amp = 2;
    }
    const size = new ResizeObserver(() => {
      ribbon.layout();
      ribbon.draw();
    });
    size.observe(box.current);
    ribbon.start();
    return () => {
      size.disconnect();
      ribbon.destroy();
    };
  }, []);

  return (
    <div ref={box} aria-hidden className="strands">
      <canvas ref={canvas} />
    </div>
  );
}
