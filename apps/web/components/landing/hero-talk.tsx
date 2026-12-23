'use client';

import { useRef, useState } from 'react';
import { Mic, X } from 'lucide-react';
import { LiveDemo } from './live-demo-lazy';

/**
 * The hero's second button. The call opens over the page, where the visitor already is, and begins at once;
 * closing it ends the call. The same demo is further down the page for people who scroll to it.
 */
export function HeroTalk() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="btn s"
        data-in="cta"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <Mic aria-hidden strokeWidth={1.75} />
        Talk to HRVoice now
      </button>
      <dialog ref={dialog} className="talk-over" aria-label="Talk to HRVoice" onClose={() => setOpen(false)}>
        <button type="button" className="talk-close" aria-label="Close" onClick={() => dialog.current?.close()}>
          <X aria-hidden strokeWidth={1.75} />
        </button>
        {open ? <LiveDemo autoStart /> : null}
      </dialog>
    </>
  );
}
