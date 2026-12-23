import { describe, expect, it } from 'vitest';
import {
  addWidget,
  colsAt,
  dropIndex,
  moveSection,
  normalizeLayout,
  parsePrefs,
  setCols,
  setHidden,
  setSetting,
  type WidgetSpec,
} from './dashboard-layout';

const ROWS = { key: 'rows', label: 'Rows', choices: [{ value: '5', label: '5' }, { value: 'all', label: 'All' }], default: '5' };
const W: WidgetSpec[] = [
  { id: 'a', cols: 4, options: [ROWS] },
  { id: 'b', cols: 2 },
  { id: 'c', cols: 2 },
  { id: 'd', cols: 4 },
];
const COLS = { a: 4, b: 2, c: 2, d: 4 };
const SETTINGS = { a: { rows: '5' }, b: {}, c: {}, d: {} };

describe('normalizeLayout', () => {
  it('gives the default board for nothing saved, junk or wrong types', () => {
    for (const raw of [undefined, null, 42, 'x', [], { order: 'a,b' }, { order: [1, null, {}] }, { cols: 'big', settings: [] }]) {
      expect(normalizeLayout(raw, W)).toEqual({ order: ['a', 'b', 'c', 'd'], hidden: [], cols: COLS, settings: SETTINGS });
    }
  });
  it('drops unknown and duplicate widgets and appends new ones at the end', () => {
    expect(normalizeLayout({ order: ['c', 'gone', 'c', 'a'], hidden: ['gone', 'a', 'a', 7] }, W)).toMatchObject({
      order: ['c', 'a', 'b', 'd'],
      hidden: ['a'],
    });
  });
  it('keeps whole widths from 1 to 4 and replaces anything else', () => {
    const l = normalizeLayout({ cols: { a: 1, b: 0, c: 2.5, d: '3' } }, W);
    expect(l.cols).toEqual({ a: 1, b: 2, c: 2, d: 4 });
    expect(normalizeLayout({ cols: { a: 5, b: -1, c: Number.NaN, d: null } }, W).cols).toEqual(COLS);
  });
  it('reads the old half/full widths', () => {
    expect(normalizeLayout({ sizes: { a: 'half', b: 'full', c: 'huge' } }, W).cols).toEqual({ a: 2, b: 4, c: 2, d: 4 });
  });
  it('keeps offered setting values only, and ignores prototype keys', () => {
    expect(normalizeLayout({ settings: { a: { rows: 'all', extra: 'x' } } }, W).settings.a).toEqual({ rows: 'all' });
    expect(normalizeLayout({ settings: { a: { rows: '1000' } } }, W).settings.a).toEqual({ rows: '5' });
    expect(normalizeLayout(JSON.parse('{"settings":{"__proto__":{"rows":"all"},"a":{"__proto__":{"rows":"all"}}}}'), W).settings.a).toEqual({ rows: '5' });
  });
  it('copes with every widget removed and with no widgets at all', () => {
    expect(normalizeLayout({ order: ['a', 'b', 'c', 'd'], hidden: ['a', 'b', 'c', 'd'] }, W).hidden).toHaveLength(4);
    expect(normalizeLayout({ order: ['a'], hidden: ['a'] }, [])).toEqual({ order: [], hidden: [], cols: {}, settings: {} });
  });
});

describe('parsePrefs', () => {
  it('falls back to HRVoice for broken JSON, unknown products and prototype tricks', () => {
    for (const t of [null, '', '{', 'null', '[]', '"x"', '{"product":"nope"}', '{"product":"__proto__"}']) {
      expect(parsePrefs(t).product).toBe('hrvoice');
    }
  });
  it('keeps a known product and only known products’ layouts', () => {
    const p = parsePrefs(JSON.stringify({ product: 'salesvoice', layouts: { hrvoice: { order: ['b'] }, evil: {}, salesvoice: 3 } }));
    expect(p.product).toBe('salesvoice');
    expect(Object.keys(p.layouts)).toEqual(['hrvoice']);
  });
});

const L = normalizeLayout({ hidden: ['b'] }, W);

describe('moveSection', () => {
  it('moves and keeps removed state, widths and settings', () => {
    expect(moveSection(L, 'a', 2)).toMatchObject({ order: ['b', 'c', 'a', 'd'], hidden: ['b'], cols: COLS, settings: SETTINGS });
  });
  it('clamps out-of-range and nonsense targets and ignores unknown ids', () => {
    expect(moveSection(L, 'a', 99).order).toEqual(['b', 'c', 'd', 'a']);
    expect(moveSection(L, 'd', -5).order).toEqual(['d', 'a', 'b', 'c']);
    expect(moveSection(L, 'b', Number.NaN)).toBe(L);
    expect(moveSection(L, 'zz', 0)).toBe(L);
    expect(moveSection(L, 'c', 2)).toBe(L);
  });
});

describe('setHidden, addWidget', () => {
  it('removes once, puts back at the end, ignores unknown ids', () => {
    const h = setHidden(setHidden(L, 'a', true), 'a', true);
    expect(h.hidden).toEqual(['b', 'a']);
    const back = addWidget(h, 'a');
    expect(back.hidden).toEqual(['b']);
    expect(back.order.at(-1)).toBe('a');
    expect(addWidget(L, 'a')).toBe(L);
    expect(setHidden(L, 'zz', true)).toBe(L);
  });
});

describe('setCols and colsAt', () => {
  it('clamps widths to 1–4 and ignores no-ops and unknown ids', () => {
    expect(setCols(L, 'a', 1).cols.a).toBe(1);
    expect(setCols(L, 'a', 9).cols.a).toBe(4);
    expect(setCols(L, 'a', 4)).toBe(L);
    expect(setCols(L, 'a', Number.NaN)).toBe(L);
    expect(setCols(L, 'zz', 2)).toBe(L);
  });
  it('turns a pointer position into whole columns', () => {
    expect(colsAt(260, 0, 250)).toBe(1);
    expect(colsAt(380, 0, 250)).toBe(2);
    expect(colsAt(-500, 0, 250)).toBe(1);
    expect(colsAt(99999, 0, 250)).toBe(4);
    expect(colsAt(100, 0, 0)).toBe(4);
  });
});

describe('setSetting', () => {
  it('changes an offered value and refuses everything else', () => {
    expect(setSetting(L, W[0]!, 'rows', 'all').settings.a).toEqual({ rows: 'all' });
    expect(setSetting(L, W[0]!, 'rows', '1000')).toBe(L);
    expect(setSetting(L, W[0]!, 'nope', 'all')).toBe(L);
    expect(setSetting(L, W[1]!, 'rows', 'all')).toBe(L);
    expect(setSetting(L, W[0]!, 'rows', '5')).toBe(L);
  });
});

describe('dropIndex', () => {
  const board = [
    { left: 0, top: 0, right: 400, bottom: 100 },
    { left: 0, top: 110, right: 195, bottom: 210 },
    { left: 205, top: 110, right: 400, bottom: 210 },
    { left: 0, top: 220, right: 400, bottom: 320 },
  ];
  it('picks the tile under the pointer, wherever in the tile it is', () => {
    expect(dropIndex({ x: 10, y: 50 }, board)).toBe(0);
    expect(dropIndex({ x: 390, y: 150 }, board)).toBe(2);
    expect(dropIndex({ x: 10, y: 300 }, board)).toBe(3);
  });
  it('picks the nearest tile in a gap or far outside the board', () => {
    expect(dropIndex({ x: 200, y: 105 }, board)).toBe(0);
    expect(dropIndex({ x: 5000, y: 5000 }, board)).toBe(3);
    expect(dropIndex({ x: -5000, y: -5000 }, board)).toBe(0);
  });
  it('returns -1 for an empty board', () => {
    expect(dropIndex({ x: 0, y: 0 }, [])).toBe(-1);
  });
});
