/** Nine questions. The pilot's steps live in How it works, so they are not repeated here. */
export const FAQ = [
  {
    question: 'Does HRVoice decide who gets hired?',
    answer:
      'No. It makes the call and writes down what the candidate said. It marks each candidate Meets all, Needs a look or Doesn’t meet, against the requirements you wrote. You listen, read and decide. It never rejects anyone.',
  },
  {
    question: 'What does the call actually sound like?',
    answer:
      'Like a short chat, not a form. It asks one question at a time and follows up on what the candidate says, for example “What’s behind the eighteen?” If the candidate cuts in, it stops and answers. Play the 83-second sample call and judge for yourself.',
  },
  {
    question: 'Will candidates know it’s automated?',
    answer:
      'If a candidate asks, it tells them plainly that it is an automated screening assistant for the hiring team, then carries on. The call opens by saying who it is calling for and why, and it never claims to be a person.',
  },
  {
    question: 'Which languages does it speak?',
    answer:
      'Calls run in English and ten Indian languages: Hindi, Bengali, Marathi, Telugu, Tamil, Gujarati, Urdu, Kannada, Malayalam and Punjabi. You pick the language for each job. English is the best tested, and Urdu is weaker on numbers, so hear a test call in your language before you go live.',
  },
  {
    question: 'Do I need a calling number to start?',
    answer:
      'No. You can make a test call in your browser today. To call candidates’ real phones, your company needs its own calling number. The phone company runs a KYC check on your company first, and we help you with it.',
  },
  {
    question: 'What does it cost?',
    answer:
      '₹20 per completed call, plus 18% GST. A call is completed when the candidate answered, spoke with HRVoice, and the call lasted at least 20 seconds. Calls that don’t connect (no answer, busy, voicemail, unreachable number) cost nothing, and test calls in your browser are free. There is no fee per user, no lock-in and no monthly minimum. Calls run about 4 to 6 minutes, and the price is per call, not per minute.',
  },
  {
    question: 'What does the candidate need to do?',
    answer: 'Nothing. They pick up an ordinary phone call, between 9 am and 8 pm IST. No account and no app.',
  },
  {
    question: 'Who can see recordings and transcripts?',
    answer:
      'Only the people you allow. Your admin decides who on your team can hear recordings and read transcripts.',
  },
  {
    question: 'What happens if a candidate doesn’t pick up?',
    answer:
      'The call is marked with what happened, such as Rang out or Voicemail, so you know it didn’t reach them. You can call them again from their page.',
  },
] as const;
