import { ArrowDownLeft, ArrowUpRight, FileSpreadsheet, FileText, Globe, Plug, User, UserPlus } from 'lucide-react';
import { SAMPLE_CALL } from '../site/sample-data';

/* What the landing page shows as examples: where candidates come from, a sample list, and one call's answers. */

export const SOURCES = [
  {
    icon: UserPlus,
    title: 'One person to call today',
    text: 'Type in a name and phone number, and HRVoice makes the call.',
    rows: [
      [User, 'Varun Singh', 'Added by you'],
      [User, 'Kavya Menon', 'Added by you'],
    ],
  },
  {
    icon: FileSpreadsheet,
    title: 'A whole list, off your desk',
    text: 'Upload your list as a CSV file, or a batch of resumes when you’re hiring. Nobody has to ring them one by one.',
    rows: [
      [FileSpreadsheet, 'customers.csv', '42 people'],
      [FileText, 'Resumes', '18 PDFs'],
    ],
  },
  {
    icon: Globe,
    title: 'Applicants called while they’re still interested',
    text: 'People who apply on your careers page go straight to HRVoice. Whoever runs your website sets it up by pasting one line.',
    rows: [
      [Globe, 'Your careers page', 'Apply form'],
      [User, 'Arjun Nair', 'Just applied'],
    ],
  },
  {
    icon: Plug,
    title: 'Records that stay up to date',
    text: 'Your developers can send people to HRVoice from your own software and get each call’s answers back in it, so nobody copies notes by hand.',
    link: { href: '/developers', label: 'For developers' },
    rows: [
      [ArrowDownLeft, 'New person', 'Received'],
      [ArrowUpRight, 'Call answers', 'Sent back'],
    ],
  },
] as const;

export const PEOPLE = [
  {
    name: SAMPLE_CALL.candidate,
    note: '4 years, 30 days notice',
    fit: 'meets',
    label: 'Meets all',
  },
  {
    name: 'Kavya Menon',
    note: '5 years, 15 days notice',
    fit: 'meets',
    label: 'Meets all',
  },
  {
    name: 'Rohan Das',
    note: '90 days notice, asks for remote',
    fit: 'look',
    label: 'Needs a look',
  },
  {
    name: 'Arjun Nair',
    note: '1 year as a software engineer',
    fit: 'no',
    label: 'Doesn’t meet',
  },
] as const;

/** A few of Varun's answers, each with the second it was said. */
export const ANSWERS = [
  {
    q: 'Notice period',
    a: '30 days, can get an earlier release',
    at: 34.79,
    hear: 'the notice period answer',
  },
  {
    q: 'Expected salary',
    a: '₹18 lakh a year',
    at: 50.90,
    hear: 'the salary answer',
  },
  {
    q: 'Three office days in Pune',
    a: 'Works for him, lives in Pune',
    at: 45.09,
    hear: 'the office days answer',
  },
] as const;

/** The recording's shape: a fixed drawing, the first 22 bars played. */
export const WAVE = Array.from({ length: 56 }, (_, i) => 18 + Math.abs(Math.sin(i * 1.7) * 62 + Math.sin(i * 0.6) * 20));
