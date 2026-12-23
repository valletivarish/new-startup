import { COMPANY } from './company';
import { founder, type LegalDoc } from './types';

/**
 * Privacy Policy text (DRAFT for the founder and a lawyer to review; not legal advice).
 * Every claim here was checked against the code; the paths are listed in the hand-off report.
 */
export const PRIVACY: LegalDoc = {
  title: 'Privacy Policy',
  description:
    'What HRVoice collects about our customers and the candidates they call, why, where it is kept, how long, and your rights under India’s Digital Personal Data Protection Act, 2023.',
  intro: [
    `HRVoice phones job candidates for hiring teams, asks the job’s questions, and sends the team the recording, transcript, answers and a summary. This policy explains what personal data that involves, who is responsible for it, and what you can do about it. It follows India’s Digital Personal Data Protection Act, 2023 (the DPDP Act).`,
    `“We”, “us” and “HRVoice” mean ${COMPANY.name}, of ${COMPANY.address}, which runs HRVoice and the website nexstopp.com.`,
  ],
  sections: [
    {
      id: 'roles',
      title: 'Who is responsible for what',
      blocks: [
        'There are two kinds of personal data here, and our role is different for each.',
        {
          list: [
            'Candidate data. A company that uses HRVoice (the customer) decides who to call and why. For the data of the candidates it adds, the customer is the Data Fiduciary under the DPDP Act and we are its Data Processor: we handle that data only to provide the service and on the customer’s instructions. If you are a candidate and want to see, correct or delete your data, the first place to ask is the company that called you.',
            'Our own data. For customer account details, website visitors, support messages and billing, we decide what is collected and why, so we are the Data Fiduciary.',
          ],
        },
      ],
    },
    {
      id: 'collect',
      title: 'What we collect',
      blocks: [
        'Customers and their team members:',
        {
          list: [
            'Account details: name, work email, password (stored as a hash, never in plain text), the workspace you belong to and your role.',
            'Settings and activity: the jobs, questions and requirements you write, who on your team can hear recordings, and an audit record of sign-ins, role changes and permission use.',
            'API keys and webhook settings. We keep only a one-way hash of an API key, and you see the key once, when you create it.',
            'Connector tokens, if you link a hiring tool. These are stored encrypted.',
            'Usage and cost records: which calls were made, how long they ran and what they cost, so we can bill you and keep the service safe.',
            'Support messages you send us through the website chat, in the app or by email, and the email address you give us.',
          ],
        },
        'Candidates, as added by a customer or by the candidate:',
        {
          list: [
            'Name and phone number, and an email address if given.',
            'Resume text, if the customer uploads it.',
            'Whether and when the candidate agreed to be called, and how (for example, the careers-page form).',
            'The call itself: the audio recording, the transcript, the answers HRVoice extracted, a summary, and the fit result (Meets all, Needs a look or Doesn’t meet) measured against requirements the customer wrote.',
            'What the candidate says on the call, which can include anything they choose to tell us, such as current pay, notice period or location.',
          ],
        },
        'We do not use the website to collect anything beyond what you type into a form or chat, plus the technical data any web server receives, such as IP address and browser type, in its logs.',
      ],
    },
    {
      id: 'how',
      title: 'How candidates reach us',
      blocks: [
        'A candidate’s details come to HRVoice in one of these ways, always through a customer: the customer types or uploads them, imports them from a hiring tool the customer has connected, sends them through our API, or the candidate fills in the customer’s careers-page form or a one-time link the customer sent.',
        'The careers-page form asks the candidate to tick a box agreeing to an automated screening call from that company, and says the call is recorded so the hiring team can review their answers. Through the API, a customer must confirm consent for each candidate before a call can be requested. Calls to a candidate without recorded consent are skipped.',
      ],
    },
    {
      id: 'use',
      title: 'What we use it for',
      blocks: [
        {
          list: [
            'To run the service: place calls, record and transcribe them, pull out answers, write the summary and fit result, and show them to the customer’s team.',
            'To run customer accounts: sign-in, roles, invitations, password resets, support and billing.',
            'To keep the service secure and working: audit records, rate limits, fixing faults and preventing misuse.',
            'To meet legal duties, such as tax records.',
          ],
        },
        'We do not sell personal data. We do not use candidate data for advertising.',
        `[[FOUNDER: confirm whether call audio or transcripts are ever used to improve HRVoice or to train any model, by us or by a processor. If not, say so here in one sentence; if yes, state it and the candidate-facing consent.]]`,
      ],
    },
    {
      id: 'calls',
      title: 'How the calls work',
      blocks: [
        'HRVoice calls only in the calling hours each customer sets for its own candidates. These are 9 am to 8 pm Indian Standard Time unless the customer changes them, and a customer may choose any hours of the day. A call that would fall outside those hours waits until they next open.',
        'HRVoice introduces itself as calling on behalf of the customer’s hiring team. It never claims to be a person. If a candidate sincerely asks whether they are talking to a person or a machine, it says it is an automated screening assistant. A candidate can end the call at any time.',
        'Every call is recorded so that the hiring team can review it. The recording is played to the customer’s team only through HRVoice, and each customer chooses which of its people may hear recordings. Customers must tell candidates about the recording before the call, as the careers-page form does.',
        founder('decide whether the call announces recording in its opening line. The opening line today does not say the call is recorded; if you add it, say so here, and if you do not, keep the sentence above that makes the customer responsible.'),
        'HRVoice does not reject anyone. It reports what the candidate said and how it compares with the customer’s requirements. A person at the customer decides what happens next.',
      ],
    },
    {
      id: 'sharing',
      title: 'Who else handles the data',
      blocks: [
        'We use outside companies to run parts of the service. They handle personal data only to do that job for us. By type, they are:',
        {
          list: [
            'Cloud hosting, for our servers and database.',
            'A telephone carrier, to place and connect calls.',
            'Speech-to-text and text-to-speech services, to understand what a candidate says and to speak to them.',
            'An AI language model service, to decide what to ask next, extract answers, write summaries and compare answers with requirements.',
            'Email delivery, for invitations, password resets and support replies.',
            'A global hosting and delivery network, which serves the website.',
          ],
        },
        'We do not give vendor names here by design; a current list is available on request. Write to us at the address in the Contact section.',
        'We also share data when the law requires it, such as a court order, and with a buyer if the business is sold, on the same terms as this policy. We share candidate data with the customer that called the candidate, and with nobody else.',
      ],
    },
    {
      id: 'where',
      title: 'Where data is kept',
      blocks: [
        'Our production API and database run on Google Cloud in India (the Mumbai region, asia-south1). The website you are reading is served by a global hosting and delivery network, which holds the site’s pages and passes requests for your account and calls through to our servers in India.',
        'Some of the outside services listed above, particularly speech, language-model and calling services, may process data on servers outside India while doing their job. India’s law allows this except to countries the Government has restricted.',
        founder('confirm where each processor (speech, language model, carrier, email) actually processes data, and whether any of it leaves India; then replace the second paragraph above with the exact position, or delete it if everything stays in India.'),
      ],
    },
    {
      id: 'keep',
      title: 'How long we keep it',
      blocks: [
        'We keep data while the customer’s account is active, because the customer needs its candidates’ results.',
        'A customer can delete a candidate from HRVoice at any time, and the workspace owner can delete the whole workspace. Either removes those records from our database.',
        `When a customer asks us to delete its data or closes its account, we delete what remains within ${founder('confirm retention period, e.g. 90 days')}. Copies held in backups are removed on the schedule: ${founder('state how long backups are kept')}.`,
        'We keep records the law requires us to keep, such as invoices and tax records, for as long as it requires.',
        'Sign-in sessions last 7 days unless you sign out sooner. Single-use candidate links expire after 7 days.',
        founder('confirm that deleting a candidate or workspace also deletes the call audio held by the calling and speech providers; the code deletes our database rows but this was not verified for provider-held audio.'),
      ],
    },
    {
      id: 'cookies',
      title: 'Cookies and similar storage',
      blocks: [
        {
          list: [
            'A session cookie keeps you signed in. It is needed for the service to work, it is set only when you sign in, and it is not readable by scripts on the page.',
            'Your browser’s local storage remembers small choices on your device: a key for the website chat conversation you started, whether the website assistant speaks its answers, and the sidebar mode in the app. Nothing in it is sent to advertisers.',
            'Browser session storage may hold an unsaved draft while you work in the app. It goes when you close the tab.',
          ],
        },
        'We do not use advertising, analytics or tracking cookies or scripts on nexstopp.com. Fonts are served from our own site. Because of that, there is no cookie banner to accept. If that changes, we will update this policy and ask first.',
      ],
    },
    {
      id: 'security',
      title: 'How we protect it',
      blocks: [
        'We take these steps today:',
        {
          list: [
            'Data moves over encrypted connections (HTTPS), and the session cookie is marked secure in production.',
            'Each customer’s data is separated from every other customer’s. Beyond checks in our code, the database itself refuses to return another workspace’s rows (row-level security, enforced on every table).',
            'Roles and permissions decide who on a customer’s team can see candidates, transcripts and recordings. Hearing recordings is a separate permission from reading transcripts.',
            'Connector tokens are encrypted before storage. API keys are stored only as hashes. Webhooks we send are signed so the receiver can check they came from us.',
            'Audit records note sign-ins, role and membership changes, invitations, permission denials and use of sensitive permissions. Resetting a password signs out every other session.',
          ],
        },
        'No system is perfectly safe. If we find a personal data breach affecting you, we will tell the affected customer and, where the law requires, the Data Protection Board of India, without undue delay.',
      ],
    },
    {
      id: 'rights',
      title: 'Your rights',
      blocks: [
        'Under the DPDP Act you can:',
        {
          list: [
            'Ask for a summary of the personal data held about you and how it is being used, and who it was shared with.',
            'Ask to correct, complete or update it.',
            'Ask to erase it, unless the law requires us or the customer to keep it.',
            'Complain to the Data Fiduciary and get a reply. This is called grievance redressal.',
            'Nominate another person to use these rights for you if you die or cannot act for yourself.',
          ],
        },
        'For our own account and website data, write to us. For candidate data, ask the company that called you; if you write to us instead, we will pass your request to that company and help it act on the request. You may also withdraw your consent to being called at any time, by telling the company or us. We will pass it on, and withdrawal does not make earlier lawful use unlawful.',
        'If a Data Fiduciary does not resolve your complaint, you can complain to the Data Protection Board of India. We ask you to give the Fiduciary the chance to resolve it first.',
      ],
    },
    {
      id: 'grievance',
      title: 'Grievance officer',
      blocks: [
        `Our grievance officer for privacy complaints is ${COMPANY.officer}. Write to the same address as in the Contact section.`,
        `We acknowledge complaints and reply within ${founder('confirm reply time, e.g. 15 days; the DPDP Rules allow no more than 90')}.`,
      ],
    },
    {
      id: 'children',
      title: 'Children',
      blocks: [
        'HRVoice is for hiring adults and is not intended for anyone under 18. Customers must not add candidates under 18 or call them. If you believe we hold a child’s data, write to us and we will delete it.',
      ],
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      blocks: [
        'We will update this page when our practices change, and change the “Last updated” date. If a change matters to you, such as a new use of your data, we will give customers notice by email or in the app before it applies.',
      ],
    },
    {
      id: 'contact',
      title: 'Contact',
      blocks: [`${COMPANY.name}, ${COMPANY.address}. Email: ${COMPANY.email}.`],
    },
  ],
};
