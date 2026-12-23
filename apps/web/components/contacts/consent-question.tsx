'use client';

/** The question asked once before a call to someone with no usable agreement (G10). Yes writes a record; No writes nothing. */

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { consentQuestion } from './labels';

export function ConsentQuestion({ reason, busy, onAnswer }: { reason: string | null; busy: boolean; onAnswer: (yes: boolean) => void }) {
  const q = reason ? consentQuestion(reason) : null;
  return (
    <Dialog open={q !== null} onOpenChange={(open) => !open && !busy && onAnswer(false)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{q?.title}</DialogTitle>
          <DialogDescription>{q?.body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary" disabled={busy} onClick={() => onAnswer(false)}>
            No
          </Button>
          <Button loading={busy} onClick={() => onAnswer(true)}>
            Yes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
