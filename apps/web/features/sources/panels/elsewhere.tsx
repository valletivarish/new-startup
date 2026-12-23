'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { PanelProps } from '../contract';

/** For sources that are set up on another page: say what happens, then go there. */
function GoTo({
  open,
  onOpenChange,
  title,
  body,
  href,
  action,
}: Pick<PanelProps, 'open' | 'onOpenChange'> & { title: string; body: string; href: string; action: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(30rem,calc(100vw-2rem))]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="secondary">
              Close
            </Button>
          </DialogClose>
          <Button asChild>
            <Link href={href}>{action}</Link>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CareersPanel({ open, onOpenChange, jobPublicId, jobTitle }: PanelProps) {
  return (
    <GoTo
      open={open}
      onOpenChange={onOpenChange}
      title="From your careers page"
      body={`Paste one line on your website and applicants fill in a short form for ${jobTitle}. They land here with the “Careers page” tag. You set the form up on this job’s Set up tab.`}
      href={`/jobs/${jobPublicId}/setup`}
      action="Open Set up"
    />
  );
}

export function ZohoPanel({ open, onOpenChange, jobTitle }: PanelProps) {
  return (
    <GoTo
      open={open}
      onOpenChange={onOpenChange}
      title="Zoho Recruit"
      body={`People in the Zoho job linked to ${jobTitle} come in on their own. Choose which Zoho job goes with which HRVoice job in Settings.`}
      href="/settings/sources"
      action="Open Settings"
    />
  );
}

export function ApiPanel({ open, onOpenChange, jobTitle }: PanelProps) {
  return (
    <GoTo
      open={open}
      onOpenChange={onOpenChange}
      title="Connect your other software"
      body={`Your IT team can send candidates to ${jobTitle} automatically with an API key. They make the key and find the steps in Settings, under For your programmer.`}
      href="/settings/advanced"
      action="Open the programmer settings"
    />
  );
}
