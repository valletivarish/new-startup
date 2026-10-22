import { describe, expect, it } from 'vitest';
import { FIT_LANES, LANE_LABEL, LANES, OVERALL } from './fit';

describe('fit lanes', () => {
  it('are one list: the filter, the labels and the chips all read it', () => {
    expect(FIT_LANES).toEqual(LANES.map((l) => l.id));
    for (const lane of LANES) {
      expect(LANE_LABEL[lane.id]).toBe(lane.label);
      expect(OVERALL[lane.id]).toEqual({ label: lane.label, tone: lane.tone, icon: lane.icon });
    }
  });

  it('say Meets all, Needs a look, Doesn’t meet, in that order, with no lane for people who weren’t screened', () => {
    expect(LANES.map((l) => l.label)).toEqual(['Meets all', 'Needs a look', 'Doesn’t meet']);
    expect(FIT_LANES).not.toContain('not_screened');
    expect(LANE_LABEL.not_screened).toBe('');
  });
});
