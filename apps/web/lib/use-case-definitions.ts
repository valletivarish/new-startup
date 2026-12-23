/**
 * The bundled use-case definitions (spec §9), with no hooks and no API client, so server
 * components (the website, page shells) can read the words too. The hook is in use-cases.ts.
 */

import type { CandidateStage } from './api';
import { getStateMeta, type StateFamily, type StateGlyph } from './status-labels';

export interface UseCaseStage {
  value: string;
  label: string;
  family: StateFamily;
  glyph: StateGlyph;
  /** A decision that takes the contact out of the active queue. */
  closing: boolean;
  /** The words a bulk change to this stage is typed out with once it is big enough to need it. */
  confirmPhrase: string;
  /** What a filter on this stage says when nobody is in it. */
  nobody: string;
  /** The toast after moving someone here: "Moved Priya forward". */
  done(who: string): string;
}

export interface UseCaseDefinition {
  id: string;
  moduleName: string;
  live: boolean;
  labels: {
    workItem: { one: string; many: string };
    contact: { one: string; many: string };
    agentDefaultName: string;
  };
  stages: UseCaseStage[];
}

const stage = (
  value: CandidateStage,
  closing: boolean,
  words: Pick<UseCaseStage, 'confirmPhrase' | 'nobody' | 'done'>,
): UseCaseStage => ({
  value,
  ...getStateMeta('candidate', value),
  closing,
  ...words,
});

export const HIRING_USE_CASE: UseCaseDefinition = {
  id: 'hiring',
  moduleName: 'HRVoice',
  live: true,
  labels: {
    workItem: { one: 'Job', many: 'Jobs' },
    contact: { one: 'Candidate', many: 'Candidates' },
    agentDefaultName: 'Hiring agent',
  },
  stages: [
    stage('new', false, {
      confirmPhrase: 'clear decision',
      nobody: 'Everyone here has a decision',
      done: (who) => `Cleared the decision for ${who}`,
    }),
    stage('screening', false, {
      confirmPhrase: 'put on hold',
      nobody: 'No one is on hold',
      done: (who) => `Put ${who} on hold`,
    }),
    stage('reviewed', true, {
      confirmPhrase: 'shortlist',
      nobody: 'No one is shortlisted yet',
      done: (who) => `Shortlisted ${who}`,
    }),
    stage('declined', true, {
      confirmPhrase: 'not selected',
      nobody: 'No one is marked as not selected',
      done: (who) => `Marked ${who} as not selected. HRVoice does not message them.`,
    }),
  ],
};

