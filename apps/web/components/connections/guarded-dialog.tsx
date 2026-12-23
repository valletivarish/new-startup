'use client';

import { useState, type ReactNode } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm';
import { Dialog, DialogContent } from '@/components/ui/dialog';

/**
 * A dialog around a form that has typed text: Escape, an outside click and Cancel ask before closing,
 * so a long email or a half-made action is never lost by accident. The form says when it has changes.
 */
export function GuardedDialog({
  className,
  onClose,
  children,
}: {
  className?: string;
  onClose: () => void;
  children: (p: { onDirty: (dirty: boolean) => void; onCancel: () => void }) => ReactNode;
}) {
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  const close = () => (dirty ? setAsking(true) : onClose());
  return (
    <>
      <Dialog open onOpenChange={(o) => !o && close()}>
        <DialogContent className={className} onInteractOutside={(e) => dirty && e.preventDefault()}>
          {children({ onDirty: setDirty, onCancel: close })}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        tone="danger"
        title="Leave without saving?"
        body="What you typed here is lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        onConfirm={() => {
          setAsking(false);
          onClose();
        }}
      />
    </>
  );
}
