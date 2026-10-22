'use client';

import { useSyncExternalStore } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/kbd';

const noSubscribe = () => () => {};
const isApple = () => /Mac|iPhone|iPad|iPod/.test(navigator.platform);

/** The people list's keyboard shortcuts: out of the way until asked for (? or the link under the list). */
export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const apple = useSyncExternalStore(noSubscribe, isApple, () => true);
  const rows: { keys: string[]; does: string }[] = [
    { keys: ['J', 'K'], does: 'Move down and up the list' },
    { keys: ['Enter'], does: 'Open the person you are on' },
    { keys: ['X'], does: 'Select or unselect that person' },
    { keys: [apple ? '⌘A' : 'Ctrl A'], does: 'Select everyone on the page' },
    { keys: ['Esc'], does: 'Clear the selection' },
    { keys: ['?'], does: 'Show this list' },
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(26rem,calc(100vw-2rem))]">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Work through the list without the mouse.</DialogDescription>
        </DialogHeader>
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 text-body">
          {rows.map((r) => (
            <div key={r.does} className="contents">
              <dt className="flex gap-1">
                {r.keys.map((k) => (
                  <Kbd key={k}>{k}</Kbd>
                ))}
              </dt>
              <dd className="m-0 text-text-2">{r.does}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
