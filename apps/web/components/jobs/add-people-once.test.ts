import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// AddPeople holds the open window of a source (a partial CSV import, say). Two instances in
// different branches of the page would unmount it when the layout switches.
describe('job board', () => {
  it('renders Add people in exactly one place', () => {
    const src = readFileSync(join(__dirname, 'job-board-view.tsx'), 'utf8');
    expect(src.match(/<AddPeople\b/g)).toHaveLength(1);
  });
});
