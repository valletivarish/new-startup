/**
 * The emails people receive: right words, links on the public web address, and a layout that
 * reads on a phone. The templates are checked on their own, then the real flows are checked end to
 * end through the capturing mail provider.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  inviteEmail,
  onWebAddress,
  passwordResetEmail,
  supportReplyEmail,
  supportUnansweredEmail,
  verifyEmailEmail,
} from '../src/notifications/email-templates.js';
import { createOrganization, inviteAndCaptureToken, registerUser, startApi, type ApiHarness } from './setup/api-harness.js';

const WEB = 'https://nexstopp.com';
const API = 'https://8-234-69-104.sslip.io';

const all = () => [
  passwordResetEmail(`${API}/api/auth/reset-password/tok?callbackURL=${WEB}/reset-password`, WEB),
  verifyEmailEmail(`${API}/api/auth/verify-email?token=tok&callbackURL=/`, WEB),
  inviteEmail({ company: 'Asha <Software> & Co', inviterName: 'Priya', url: `${WEB}/invitations/accept?token=t`, hours: 72 }),
  supportUnansweredEmail({ subject: 'How do I add a job?', ref: 'ABC123' }),
  supportReplyEmail({ subject: 'Hi', ref: 'ABC123', body: 'First line.\n\nSecond line.', webUrl: WEB, inApp: true }),
];

describe('email templates', () => {
  it('moves links to the public web address and keeps the path and query', () => {
    expect(onWebAddress(`${API}/api/auth/reset-password/tok?callbackURL=x`, WEB)).toBe(
      `${WEB}/api/auth/reset-password/tok?callbackURL=x`,
    );
  });

  it('never shows the API address, and sends the confirm link to Jobs afterwards', () => {
    for (const mail of all()) {
      expect(mail.text).not.toContain('sslip.io');
      expect(mail.html).not.toContain('sslip.io');
    }
    const verify = verifyEmailEmail(`${API}/api/auth/verify-email?token=tok&callbackURL=/`, WEB);
    expect(verify.text).toContain(`callbackURL=${encodeURIComponent(`${WEB}/jobs`)}`);
  });

  it('reads on a phone: one column, viewport, a full-width button, and a typed-out link', () => {
    const mail = passwordResetEmail(`${API}/api/auth/reset-password/tok`, WEB);
    expect(mail.html).toContain('name="viewport"');
    expect(mail.html).toContain('max-width:520px');
    expect(mail.html).toMatch(/display:block[^"]*width:100%/);
    expect(mail.html).toContain('Or paste this address');
  });

  it('escapes names and text in HTML', () => {
    const mail = all()[2]!;
    expect(mail.html).toContain('Asha &lt;Software&gt; &amp; Co');
    expect(mail.html).not.toContain('<Software>');
  });

  it('names who invited you, and still works without a name', () => {
    expect(all()[2]!.text).toContain('Priya invited you to join Asha <Software> & Co on HRVoice.');
    const anon = inviteEmail({ company: 'Acme', url: 'https://x/y', hours: 72 });
    expect(anon.text).toContain('You’ve been invited to join Acme on HRVoice.');
  });

  it('follows the copy standard: no agent, no vendor names, no dashboard link', () => {
    for (const mail of all()) {
      const words = `${mail.subject} ${mail.text}`;
      expect(words).not.toMatch(/\bagent\b|elevenlabs|exotel|sarvam|twilio|gemini|\/dashboard/i);
    }
  });
});

let api: ApiHarness;
beforeAll(async () => {
  api = await startApi();
}, 120_000);
afterAll(async () => {
  await api?.close();
});

describe('emails from the real flows', () => {
  it('password reset and sign-up confirmation link to the web address, not the API', async () => {
    const user = await registerUser(api, 'mail-flow');
    await api.request({
      method: 'POST',
      url: '/api/auth/request-password-reset',
      payload: { email: user.email, redirectTo: 'http://localhost:3000/reset-password' },
    });
    const reset = api.outbox.find((m) => m.to === user.email && m.subject === 'Reset your HRVoice password');
    expect(reset?.text).toContain('http://localhost:3000/api/auth/reset-password/');
    expect(reset?.text).not.toContain('localhost:3001');
    expect(reset?.html).toContain('Choose a new password');

    const verify = api.outbox.find((m) => m.to === user.email && m.subject === 'Confirm your email for HRVoice');
    expect(verify?.text).toContain('http://localhost:3000/api/auth/verify-email');
    expect(verify?.text).not.toContain('localhost:3001');
  });

  it('an invite names the inviter and the company', async () => {
    const owner = await registerUser(api, 'Dana-Owner');
    await createOrganization(api, owner, 'Invite Mail Co');
    await inviteAndCaptureToken(api, owner, 'guest-mail@example.test', 'analyst');
    const mail = api.outbox.find((m) => m.to === 'guest-mail@example.test');
    expect(mail?.subject).toBe('You’re invited to join Invite Mail Co on HRVoice');
    expect(mail?.text).toContain('Dana-Owner invited you to join Invite Mail Co on HRVoice.');
    expect(mail?.text).toContain('http://localhost:3000/invitations/accept?token=');
    expect(mail?.html).toContain('Join on HRVoice');
  });
});
