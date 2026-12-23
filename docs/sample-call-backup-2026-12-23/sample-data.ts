/**
 * Sample data for the website only. Every name, number and answer here is
 * illustrative. Nothing in
 * this file is read by the app or presented as a real customer or result.
 * The agent's lines mirror the real hiring definition's opening and flow.
 */

export const SAMPLE_COMPANY = 'Tarun Labs';

export const SAMPLE_JOB = {
  title: 'Java backend engineer',
  location: 'Pune',
} as const;

export type SampleStripState =
  | 'not_called'
  | 'calling'
  | 'on_call'
  | 'ready_for_review'
  | 'no_answer'
  | 'voicemail'
  | 'moved_forward'
  | 'on_hold'
  | 'not_moving_forward';

export interface SampleCandidate {
  id: string;
  name: string;
  phoneMasked: string;
  state: SampleStripState;
  /** Questions answered, out of the job's six. Null before a call. */
  answered: number | null;
  /** Call length in seconds. Null before a call. */
  durationSeconds: number | null;
}

/** The people on the sample job. Used by the hero board and the desk demo. */
export const SAMPLE_CANDIDATES: readonly SampleCandidate[] = [
  { id: 'arjun', name: 'Arjun Nair', phoneMasked: '+91 98•••• 2231', state: 'calling', answered: null, durationSeconds: null },
  { id: 'meera', name: 'Meera Iyer', phoneMasked: '+91 99•••• 7810', state: 'calling', answered: null, durationSeconds: null },
  { id: 'sameer', name: 'Sameer Qureshi', phoneMasked: '+91 97•••• 0442', state: 'not_called', answered: null, durationSeconds: null },
  { id: 'varun', name: 'Varun Singh', phoneMasked: '+91 98•••• 4410', state: 'on_call', answered: 2, durationSeconds: 37 },
  { id: 'kavya', name: 'Kavya Menon', phoneMasked: '+91 90•••• 6123', state: 'ready_for_review', answered: 6, durationSeconds: 252 },
  { id: 'rohan', name: 'Rohan Das', phoneMasked: '+91 96•••• 3378', state: 'ready_for_review', answered: 5, durationSeconds: 220 },
  { id: 'ananya', name: 'Ananya Kulkarni', phoneMasked: '+91 93•••• 9014', state: 'not_called', answered: null, durationSeconds: null },
  { id: 'farhan', name: 'Farhan Sheikh', phoneMasked: '+91 95•••• 5520', state: 'no_answer', answered: null, durationSeconds: null },
  { id: 'divya', name: 'Divya Pillai', phoneMasked: '+91 91•••• 8846', state: 'voicemail', answered: null, durationSeconds: null },
  { id: 'vikram', name: 'Vikram Rao', phoneMasked: '+91 99•••• 1207', state: 'moved_forward', answered: 6, durationSeconds: 268 },
  { id: 'neha', name: 'Neha Joshi', phoneMasked: '+91 98•••• 6639', state: 'on_hold', answered: 4, durationSeconds: 194 },
];

export interface SampleTurn {
  speaker: 'agent' | 'contact';
  /** Seconds from the start of the call. */
  at: number;
  text: string;
}

export interface SampleAnswer {
  question: string;
  /** Null when the candidate did not answer. Never filled in by us. */
  answer: string | null;
  /** Second of the call the answer came from. */
  at: number | null;
  extra?: boolean;
}

/**
 * One complete sample screening call, start to finish, as heard in the sample recording
 * (public/audio/sample-call.mp3). It follows the real screening: the hiring team's opening line,
 * one question at a time from the job's six, and only those, each about this role (Spring Boot,
 * Kafka, the Pune office). Each turn's text is what the recording says, and its `at` is its first word.
 */
export const SAMPLE_CALL = {
  candidate: 'Varun Singh',
  durationSeconds: 94,
  language: 'English',
  turns: [
    { speaker: 'agent', at: 0.0, text: `Hi, I’m calling from the ${SAMPLE_COMPANY} hiring team about the Java backend engineer role you applied for. Do you have a couple of minutes to talk?` },
    { speaker: 'contact', at: 7.42, text: `Yes, this is a good time. Go ahead.` },
    { speaker: 'agent', at: 10.0, text: `Thanks, Varun. How many years have you worked with Java and Spring Boot?` },
    { speaker: 'contact', at: 13.93, text: `About four years. For the last two, I’ve been building Spring Boot microservices for a payments team.` },
    { speaker: 'agent', at: 20.32, text: `Good. The team you’d join runs most of its services on Kafka. How have you used Kafka in your work?` },
    { speaker: 'contact', at: 26.54, text: `I built the Kafka consumers for our payment events, including the retry handling when a message fails.` },
    { speaker: 'agent', at: 33.04, text: `Thanks. What’s your notice period?` },
    { speaker: 'contact', at: 35.38, text: `Thirty days. I can get an earlier release if the team needs me sooner.` },
    { speaker: 'agent', at: 40.4, text: `Okay. The role is hybrid, three days a week at the Pune office. Does that work for you?` },
    { speaker: 'contact', at: 45.68, text: `Yes, that’s fine, I live in Pune. Can I choose which three days?` },
    { speaker: 'agent', at: 50.4, text: `I’ll ask the hiring team, and they’ll confirm that with you. What’s your current salary, and what are you expecting?` },
    { speaker: 'contact', at: 56.52, text: `My current salary is thirteen lakh a year, and I’m expecting eighteen.` },
    { speaker: 'agent', at: 61.36, text: `What’s the eighteen based on?` },
    { speaker: 'contact', at: 62.95, text: `I lead a team of three engineers and own our payment services end to end, and I already have an offer at seventeen lakh.` },
    { speaker: 'agent', at: 72.16, text: `Thanks, that’s clear. Are you free for a technical interview next week?` },
    { speaker: 'contact', at: 76.19, text: `Yes, Tuesday or Wednesday afternoon. Is the first round online?` },
    { speaker: 'agent', at: 80.56, text: `Yes. It’s an online technical interview, about an hour, with two engineers from the team. That’s all from my side, Varun. The hiring team will review this call and get back to you.` },
    { speaker: 'contact', at: 91.21, text: `Great, thank you. Bye!` },
    { speaker: 'agent', at: 93.04, text: `Bye, have a good day!` },
  ] satisfies SampleTurn[],
  // The job's six questions, in the order HRVoice asks them, then what he raised himself.
  answers: [
    { question: 'Java and Spring Boot experience', answer: 'About four years. The last two building Spring Boot microservices for a payments team', at: 13.93 },
    { question: 'Kafka', answer: 'Built the Kafka consumers for payment events, including retries when a message fails', at: 26.54 },
    { question: 'Notice period', answer: 'Thirty days. Can get an earlier release', at: 35.38 },
    { question: 'Hybrid, three office days a week in Pune', answer: 'Works for him. Lives in Pune', at: 45.68 },
    { question: 'Current and expected salary', answer: 'Earns ₹13 lakh a year, expects ₹18 lakh. Leads a team of three and has an offer at ₹17 lakh', at: 56.52 },
    { question: 'Technical interview next week', answer: 'Free Tuesday or Wednesday afternoon', at: 76.19 },
    { question: 'Asked about office days', answer: 'Wants to choose which three days he comes in. Passed to the hiring team', at: 45.68, extra: true },
    { question: 'Asked about the first round', answer: 'Told it’s an online technical interview, about an hour, with two engineers', at: 76.19, extra: true },
  ] satisfies SampleAnswer[],
  summary:
    'Varun has about four years with Java and Spring Boot; for the last two he has built Spring Boot microservices for a payments team, including the Kafka consumers for payment events and their retry handling. His notice period is thirty days, and he can get an earlier release. He lives in Pune and is fine with three office days a week. He earns ₹13 lakh a year and expects ₹18 lakh: he leads a team of three engineers, owns the payment services end to end, and has an offer at ₹17 lakh. He is free for a technical interview on Tuesday or Wednesday afternoon. He asked whether he can choose his three office days; HRVoice passed that to the hiring team.',
} as const;
