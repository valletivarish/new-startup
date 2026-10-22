import type { SourceManifest } from '../contract';

const csv: SourceManifest = {
  id: 'csv',
  order: 30,
  group: 'import',
  label: 'Upload a CSV file',
  description: 'Add many people at once from a spreadsheet saved as CSV.',
  tag: 'CSV',
  permission: 'candidates.create',
  available: () => 'enabled',
};

export default csv;
