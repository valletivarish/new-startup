'use client';

import { Fragment, useId, useState, type FormEvent } from 'react';
import { UserPlus } from 'lucide-react';
import { toast } from 'sonner';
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
import { Field, FileInput, Input, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { PhoneField } from '@/components/PhoneField';
import {
  createCandidate,
} from '@/lib/api';
import type { PanelProps } from '../contract';
import { toUserMessage, type UserMessage } from '@/lib/errors';
import { isCallableMobile, splitE164 } from '@/lib/phone-field';
import { ACCEPT_DOCUMENT, fileToBase64, resolveUploadContentType } from '@/lib/upload';

/** One candidate: name, mobile, and a resume file or pasted resume (the number can come from it). */
export default function AddPersonPanel(props: PanelProps) {
  return <PersonForm {...props} fromResume={false} />;
}

/** The same form, led by the resume: HRVoice reads the mobile number from it. */
export function AddFromResumePanel(props: PanelProps) {
  return <PersonForm {...props} fromResume />;
}

function PersonForm({ open, onOpenChange, jobId, jobTitle, onDone, fromResume }: PanelProps & { fromResume: boolean }) {
  const formId = useId();
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [resumeText, setResumeText] = useState('');
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; phone?: string; resume?: string }>({});
  const [failure, setFailure] = useState<UserMessage | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const name = fullName.trim();
    const mobile = phone.trim();
    const next = {
      name: name ? undefined : 'Enter their full name.',
      phone: mobile
        ? isCallableMobile(mobile)
          ? undefined
          : 'That doesn’t look like a mobile number. Check the digits.'
        : resumeText.trim() || resumeFile || fromResume
          ? undefined
          : 'Add a mobile number, or a resume that has one.',
      resume: fromResume && !resumeText.trim() && !resumeFile ? 'Upload a resume or paste it.' : undefined,
    };
    setErrors(next);
    if (next.name || next.phone || next.resume || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await createCandidate({
        jobId,
        fullName: name,
        phone: mobile || undefined,
        countryCode: mobile ? `+${splitE164(mobile).dial}` : '+91',
        resumeText: resumeText.trim() || undefined,
        resumeFile: resumeFile
          ? {
              name: resumeFile.name,
              contentType: resolveUploadContentType(resumeFile),
              content: await fileToBase64(resumeFile),
              contentEncoding: 'base64',
            }
          : undefined,
      });
      toast.success(`Added ${name}`);
      setFullName('');
      setPhone('');
      setResumeText('');
      setResumeFile(null);
      onOpenChange(false);
      onDone();
    } catch (e) {
      setFailure(toUserMessage(e, 'add this candidate'));
    } finally {
      setBusy(false);
    }
  }

  const nameField = (
    <Field key="name" label="Full name" error={errors.name}>
      <Input value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="off" />
    </Field>
  );
  const phoneField = (
    <Field
      key="phone"
      label={fromResume ? 'Mobile number (optional)' : 'Mobile number'}
      hint={
        fromResume
          ? 'Only if the resume has none, or you want a different number.'
          : 'Needed to call them. Leave it empty if their resume has it.'
      }
      error={errors.phone}
    >
      <PhoneField value={phone} onChange={setPhone} placeholder="Mobile number" />
    </Field>
  );
  const resumeFields = (
    <Fragment key="resume">
      <Field label={fromResume ? 'Resume file' : 'Resume (optional)'} hint="PDF, Word, PowerPoint or text." error={errors.resume}>
        <FileInput accept={ACCEPT_DOCUMENT} onFileChange={setResumeFile} emptyLabel="No file chosen" />
      </Field>
      <Field label={fromResume ? 'Or paste their resume' : 'Or paste their resume (optional)'}>
        <Textarea value={resumeText} onChange={(e) => setResumeText(e.target.value)} rows={3} />
      </Field>
    </Fragment>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        // The file picker starts empty when the dialog opens again, so the chosen file goes too.
        if (!next) {
          setResumeFile(null);
          setErrors({});
          setFailure(null);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="w-[min(30rem,calc(100vw-2rem))]">
        <DialogHeader>
          <DialogTitle>{fromResume ? 'Add from a resume' : 'Add a candidate'}</DialogTitle>
          <DialogDescription>
            {fromResume
              ? `They join ${jobTitle}. HRVoice reads their mobile number from the resume and calls it.`
              : `They join ${jobTitle}. HRVoice calls the mobile number you add here.`}
          </DialogDescription>
        </DialogHeader>
        <form id={formId} noValidate onSubmit={(e) => void submit(e)} className="grid gap-4">
          {failure ? (
            <Alert kind="error" title={failure.title}>
              {failure.detail}
            </Alert>
          ) : null}
          {fromResume ? [resumeFields, nameField, phoneField] : [nameField, phoneField, resumeFields]}
        </form>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="secondary" disabled={busy}>
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" form={formId} loading={busy}>
            <UserPlus aria-hidden strokeWidth={1.5} />
            Add candidate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
