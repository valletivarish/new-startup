import type { VoiceSessionService } from '../../../providers/elevenlabs/voice-session.service.js';
import type { ReadinessStep } from '../readiness.js';

/** Said when a real phone call is refused for want of a calling number (the existing 409 text). */
export const NO_CALLING_NUMBER =
  'Live phone calling is not connected for this company yet. Use a browser screen for now, or ask us to connect a phone line.';

/**
 * The company's calling number, judged for this job's voice engine by the same check the dialler
 * runs. It blocks real phone calls only: it never changes a job's status and never stops test calls.
 */
export const callingNumberStep = (voice: Pick<VoiceSessionService, 'isLineConnected'>): ReadinessStep => ({
  id: 'calling-number',
  order: 40,
  title: 'Calling number',
  blocks: 'phone',
  // Checking the company line is for people who can place or test calls.
  anyPermission: ['calls.initiate', 'agents.test'],
  action: { label: 'Set up your calling number', href: '/settings/calling?back=job' },
  refusal: NO_CALLING_NUMBER,
  async check(job) {
    return voice.isLineConnected(job.voiceEngine)
      ? { done: true }
      : { done: false, detail: 'Test calls in your browser work now. Phone calls need your calling number.' };
  },
});
