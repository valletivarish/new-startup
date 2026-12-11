'use client';

import { useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { cn } from '../ui/cn';
import { openChat } from '../../lib/support-chat-ui';
import { readChatToken } from './support-chat';

/*
  The footer's way to reach the team: one card, one button. It opens the "Ask anything" panel
  on its "Talk to a person" tab, where the conversation lives. `/#contact-support` lands here.
*/
export function SupportCard({ className }: { className?: string }) {
  const [returning, setReturning] = useState(false);
  useEffect(() => setReturning(readChatToken() !== null), []);
  return (
    <section
      id="contact-support"
      aria-labelledby="contact-support-h"
      className={cn(
        'flex max-w-[40rem] scroll-mt-24 flex-wrap items-center gap-x-6 gap-y-4 rounded-[20px] border border-site-line bg-site-raised p-5 backdrop-blur-xl sm:p-6',
        className,
      )}
    >
      <div className="grid min-w-0 flex-1 basis-60 gap-1.5">
        <h2 id="contact-support-h" className="m-0 text-[1.0625rem] font-medium tracking-[-0.01em] text-site-fg">
          Questions? Talk to the team
        </h2>
        <p className="m-0 text-[0.9375rem] leading-relaxed text-site-fg-2">
          A person reads every message and replies here and by email. For quick answers about calls, price or setup, the
          helper in the corner replies instantly.
        </p>
      </div>
      <button
        type="button"
        className="dbtn s gap-2 !h-11 !px-5 !text-[0.9375rem] [&_svg]:size-4"
        onClick={() => openChat('person')}
      >
        <MessageCircle aria-hidden strokeWidth={1.75} />
        {returning ? 'Open your conversation' : 'Talk to a person'}
      </button>
    </section>
  );
}
