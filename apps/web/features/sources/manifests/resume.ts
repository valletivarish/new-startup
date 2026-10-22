import type { SourceManifest } from '../contract';

const resume: SourceManifest = {
  id: 'resume',
  order: 20,
  group: 'enter',
  label: 'Add from a resume',
  description: 'Upload a resume or paste it. HRVoice reads the mobile number from it.',
  tag: 'Resume',
  permission: 'candidates.create',
  available: () => 'enabled',
};

export default resume;
