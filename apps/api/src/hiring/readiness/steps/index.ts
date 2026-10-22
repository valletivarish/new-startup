import type { Database } from '@platform/db';

import type { VoiceSessionService } from '../../../providers/elevenlabs/voice-session.service.js';
import type { JobsService } from '../../jobs.service.js';
import type { ReadinessStep } from '../readiness.js';
import { callingNumberStep } from './calling-number.js';
import { callSetupStep } from './call-setup.js';
import { descriptionStep } from './description.js';
import { peopleStep } from './people.js';
import { purposeStep } from './purpose.js';

/** The step list. A new check is one file in this folder and one line here. */
export function createReadinessSteps(deps: {
  database: Database;
  jobs: Pick<JobsService, 'listKnowledge'>;
  voice: Pick<VoiceSessionService, 'isLineConnected'>;
}): ReadinessStep[] {
  return [
    purposeStep,
    descriptionStep(deps.jobs),
    callSetupStep(deps.database),
    peopleStep(deps.database),
    callingNumberStep(deps.voice),
  ];
}
