'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { VoiceRibbon } from '@/components/landing/voice-ribbon';

/** The ease every sign-in movement shares: quick off the mark, long settle. */
export const AUTH_EASE = [0.32, 0.72, 0, 1] as const;

/**
 * The words beside the sign-in card, and the home page's ribbon under them. A new `beat` swaps the words and
 * sends one swell down the ribbon, as if HRVoice had just said them. Under reduced motion the ribbon is a still picture.
 */
export function AuthPitch({ title, sub, beat = 0 }: { title: ReactNode; sub: ReactNode; beat?: number }) {
  const spokeAt = useRef(0);
  const first = useRef(true);
  const [talking, setTalking] = useState(false);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    spokeAt.current = performance.now();
    setTalking(true); // violet while it speaks, paper again after
    const done = setTimeout(() => setTalking(false), 1600);
    return () => clearTimeout(done);
  }, [beat]);
  // About a second and a half of voice: a rise, a wobble like syllables, then quiet.
  const level = () => {
    const t = (performance.now() - spokeAt.current) / 1000;
    if (!spokeAt.current || t > 1.6) return 0;
    return Math.sin((Math.PI * t) / 1.6) * (0.55 + 0.45 * Math.abs(Math.sin(t * 11)));
  };
  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={beat}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: AUTH_EASE }}
          aria-live="polite"
        >
          <p className="auth-pitch">{title}</p>
          <p className="m-0 mt-4 max-w-[40ch] text-md leading-relaxed text-text-2">{sub}</p>
        </motion.div>
      </AnimatePresence>
      <div className="auth-ribbon">
        <VoiceRibbon mode="live" speaking={talking} levels={() => ({ agent: level(), you: 0 })} />
      </div>
    </MotionConfig>
  );
}
