import type { SourceManifest } from '../contract';

const csv: SourceManifest = {
  id: 'csv',
  order: 30,
  group: 'import',
  label: 'Upload a spreadsheet',
  description: 'Add many people at once from Excel or Google Sheets.',
  tag: 'CSV',
  permission: 'candidates.create',
  available: () => 'enabled',
};

export default csv;
