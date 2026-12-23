/**
 * The words and layout of every email the app sends to a person. Each template returns a plain
 * text body (always) and an HTML body that reads on a phone: one column, 16px text, a full-width
 * button. Links always use the public web address, never the API's own, so a person sees the
 * address they know.
 */

export interface Email {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The same link on the public web address. The web app forwards /api/auth to the API. */
export function onWebAddress(url: string, webUrl: string): string {
  const link = new URL(url, webUrl);
  const web = new URL(webUrl);
  link.protocol = web.protocol;
  link.host = web.host;
  return link.toString();
}

interface Layout {
  readonly preheader: string;
  readonly heading: string;
  readonly paragraphs: readonly string[];
  readonly button?: { readonly label: string; readonly url: string };
  readonly small?: string;
}

function page({ preheader, heading, paragraphs, button, small }: Layout): string {
  const p = (t: string) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#1c2430;white-space:pre-line">${esc(t)}</p>`;
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(heading)}</title></head>` +
    `<body style="margin:0;padding:0;background:#f3f5f7">` +
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f7"><tr><td align="center" style="padding:24px 12px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px">` +
    `<tr><td style="padding:28px 24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">` +
    `<p style="margin:0 0 20px;font-size:15px;font-weight:600;color:#1c2430">HRVoice</p>` +
    `<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;font-weight:600;color:#1c2430">${esc(heading)}</h1>` +
    paragraphs.map(p).join('') +
    (button
      ? `<p style="margin:24px 0"><a href="${esc(button.url)}" style="display:block;box-sizing:border-box;width:100%;padding:14px 20px;border-radius:10px;background:#0f1826;color:#ffffff;font-size:16px;font-weight:600;text-align:center;text-decoration:none">${esc(button.label)}</a></p>` +
        `<p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#5b6675">Or paste this address into your browser:<br><a href="${esc(button.url)}" style="color:#3b5b78;word-break:break-all">${esc(button.url)}</a></p>`
      : '') +
    (small ? `<p style="margin:0;font-size:13px;line-height:1.5;color:#5b6675">${esc(small)}</p>` : '') +
    `</td></tr></table></td></tr></table></body></html>`
  );
}

export function passwordResetEmail(url: string, webUrl: string): Email {
  const link = onWebAddress(url, webUrl);
  const intro = 'Someone asked to reset the password for your HRVoice account. Open the link to choose a new one. It works once.';
  const small = 'If this wasn’t you, ignore this email. Your password stays the same.';
  return {
    subject: 'Reset your HRVoice password',
    text: `${intro}\n\n${link}\n\n${small}`,
    html: page({
      preheader: 'Choose a new password for your HRVoice account.',
      heading: 'Reset your password',
      paragraphs: [intro],
      button: { label: 'Choose a new password', url: link },
      small,
    }),
  };
}

/** After confirming, the person lands in the app on Jobs, not on the API's raw answer. */
export function verifyEmailEmail(url: string, webUrl: string): Email {
  const confirm = new URL(url);
  confirm.searchParams.set('callbackURL', new URL('/jobs', webUrl).toString());
  const link = onWebAddress(confirm.toString(), webUrl);
  const intro = 'Confirm that this is your email address for HRVoice. You can keep using HRVoice either way.';
  return {
    subject: 'Confirm your email for HRVoice',
    text: `${intro}\n\n${link}`,
    html: page({
      preheader: 'Confirm your email address for HRVoice.',
      heading: 'Confirm your email',
      paragraphs: [intro],
      button: { label: 'Confirm my email', url: link },
    }),
  };
}

export function inviteEmail(p: { company: string; inviterName?: string | undefined; url: string; hours: number }): Email {
  const who = p.inviterName?.trim() ? `${p.inviterName.trim()} invited you` : 'You’ve been invited';
  const intro = `${who} to join ${p.company} on HRVoice.`;
  const when = `The link works for ${p.hours} hours.`;
  const small = 'If the link asks you to sign in, use the email address this was sent to.';
  return {
    subject: `You’re invited to join ${p.company} on HRVoice`,
    text: `${intro}\n\nOpen this link to join. ${when}\n${p.url}\n\n${small}`,
    html: page({
      preheader: `Join ${p.company} on HRVoice.`,
      heading: `Join ${p.company}`,
      paragraphs: [intro, when],
      button: { label: 'Join on HRVoice', url: p.url },
      small,
    }),
  };
}

/** Sent when a chat with the team has gone unanswered, so the person doesn't have to wait on the page. */
export function supportUnansweredEmail(p: { subject: string; ref: string }): Email {
  const intro = 'Thanks for writing to HRVoice. Nobody has answered your chat yet, so we’ll reply here by email.';
  const yours = `Your message: “${p.subject}”`;
  const small = 'Reply to this email to add anything.';
  return {
    subject: `We have your message [#${p.ref}]`,
    text: `${intro}\n\n${yours}\n\n${small}`,
    html: page({
      preheader: 'We’ll reply to you by email.',
      heading: 'We have your message',
      paragraphs: [intro, yours],
      small,
    }),
  };
}

/** A reply from the team. The conversation also lives in the app for people with a company. */
export function supportReplyEmail(p: { subject: string; ref: string; body: string; webUrl: string; inApp: boolean }): Email {
  const open = p.inApp ? `You can also read the conversation under Get help in HRVoice: ${p.webUrl}/jobs` : '';
  const small = 'Reply to this email to answer.';
  const text = `HRVoice support replied:\n\n${p.body}\n\n${open ? `${open}\n` : ''}${small}`;
  return {
    subject: `Re: ${p.subject} [#${p.ref}]`,
    text,
    html: page({
      preheader: p.body.slice(0, 90),
      heading: 'HRVoice support replied',
      paragraphs: [...p.body.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean), ...(open ? [open] : [])],
      small,
    }),
  };
}

/** Minutes emails to a company's owners and administrators: running low, run out, about to expire. */
export type MinutesEmail =
  | { kind: 'low'; minutesLeft: number; billingUrl: string }
  | { kind: 'empty'; billingUrl: string }
  | { kind: 'renew'; plan: string; endsOn: string; days: number; billingUrl: string }
  | { kind: 'ended'; plan: string; endedOn: string; billingUrl: string }
  | { kind: 'invoice'; number: string; totalInr: string; invoiceUrl: string }
  | { kind: 'order'; company: string; description: string; totalInr: string; adminUrl: string };

export function minutesEmail(p: MinutesEmail): Email {
  const content =
    p.kind === 'low'
      ? {
          subject: 'Your HRVoice minutes are running low',
          heading: 'Your minutes are running low',
          paragraphs: [
            `You have about ${p.minutesLeft} minutes of calls left.`,
            'When they run out, new calls wait until you add more. A call that is already in progress always finishes.',
          ],
          button: { label: 'Add minutes', url: p.billingUrl },
        }
      : p.kind === 'empty'
        ? {
            subject: 'Your HRVoice minutes have run out',
            heading: 'Your minutes have run out',
            paragraphs: [
              'New calls are waiting and go out as soon as you add minutes.',
              'Calls that were already in progress finished normally.',
            ],
            button: { label: 'Add minutes', url: p.billingUrl },
          }
        : p.kind === 'ended'
          ? {
              subject: `Your HRVoice ${p.plan} membership has ended`,
              heading: `Your ${p.plan} membership ended on ${p.endedOn}`,
              paragraphs: [
                'The minutes that came with it have ended too, and it didn’t renew on its own.',
                'New calls wait until you buy a membership or add minutes. Calls you queued stay queued.',
              ],
              button: { label: 'Choose a membership', url: p.billingUrl },
            }
        : p.kind === 'invoice'
          ? {
              subject: `Your HRVoice invoice ${p.number}`,
              heading: 'Thank you, your payment has arrived',
              paragraphs: [
                `Your tax invoice ${p.number} for ₹${p.totalInr} is ready. Open it to print it or save it as a PDF.`,
              ],
              button: { label: 'Open the invoice', url: p.invoiceUrl },
            }
        : p.kind === 'renew'
          ? {
              subject: `Your HRVoice membership ends on ${p.endsOn}`,
              heading: `Your ${p.plan} membership ends ${p.days <= 1 ? 'tomorrow' : `on ${p.endsOn}`}`,
              paragraphs: [
                `Your ${p.plan} membership ends on ${p.endsOn}. It doesn’t renew on its own.`,
                'Renew before then to keep calling without a gap. Calls you queue after it ends wait until you renew.',
              ],
              button: { label: 'Renew membership', url: p.billingUrl },
            }
          : {
              subject: `New order waiting for payment: ${p.company}`,
              heading: 'An order is waiting for payment',
              paragraphs: [
                `${p.company} ordered ${p.description}, ₹${p.totalInr} including GST.`,
                'Send them payment details. When the money arrives, mark the order paid in the admin page.',
              ],
              button: { label: 'Open the admin page', url: p.adminUrl },
            };
  const text = `${content.paragraphs.join('\n\n')}\n\n${content.button.label}: ${content.button.url}`;
  return {
    subject: content.subject,
    text,
    html: page({ preheader: content.paragraphs[0]!, heading: content.heading, paragraphs: content.paragraphs, button: content.button }),
  };
}
