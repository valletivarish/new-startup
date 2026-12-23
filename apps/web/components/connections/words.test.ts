import { describe, expect, it } from 'vitest';
import {
  checkedText,
  daysText,
  deleteActionBody,
  hostOf,
  keepFieldsFrom,
  listNames,
  missingInputs,
  moveItem,
  nameFromText,
  outcomeText,
  placeholdersIn,
  plainName,
  usedByText,
} from './words';

describe('names', () => {
  it('turns what a person types into the name the server keeps, and back', () => {
    expect(nameFromText('Find order')).toBe('find_order');
    expect(nameFromText('  Where is my parcel?! ')).toBe('where_is_my_parcel');
    expect(nameFromText('12 orders')).toBe('orders');
    expect(nameFromText('???')).toBe('');
    expect(nameFromText('a'.repeat(60))).toHaveLength(40);
    expect(plainName('find_order')).toBe('Find order');
  });
});

describe('addresses', () => {
  it('finds the {placeholders} once each, and the ones without an input', () => {
    const url = 'https://shop.example.test/orders/{orderNumber}/items/{orderNumber}?c={callerNumber}&x={extra}';
    expect(placeholdersIn(url)).toEqual(['orderNumber', 'callerNumber', 'extra']);
    expect(missingInputs(url, [{ name: 'orderNumber' }])).toEqual(['extra']);
    expect(hostOf('https://shop.example.test/orders')).toBe('shop.example.test');
  });
});

describe('runs and lists', () => {
  it('says how a run went in five words, from the outcome or the old status', () => {
    expect(outcomeText({ outcome: 'done' })).toBe('Done');
    expect(outcomeText({ outcome: 'failed' })).toBe('Did not work');
    expect(outcomeText({ outcome: 'denied' })).toBe('Not allowed');
    expect(outcomeText({ outcome: 'not_confirmed' })).toBe('Not confirmed');
    expect(outcomeText({ outcome: 'too_slow' })).toBe('Too slow');
    expect(outcomeText({ status: 'ok' })).toBe('Done');
    expect(outcomeText({ status: 'timed_out' })).toBe('Too slow');
    expect(outcomeText({ status: 'mystery' })).toBe('');
  });

  it('names who uses an action and what deleting it does', () => {
    expect(usedByText([])).toBe('No assistant uses it yet');
    expect(listNames(['A', 'B', 'C', 'D'])).toBe('A, B and 2 more');
    expect(deleteActionBody({ name: 'find_order', usedBy: [{ id: '1', name: 'Reception' }] })).toContain('Reception uses “Find order”. They stop having it');
    expect(deleteActionBody({ name: 'find_order', usedBy: [] })).toContain('Nothing uses');
  });

  it('says when a connection was last checked', () => {
    expect(checkedText(null, () => 'x')).toBe('Not checked yet');
    expect(checkedText('2026-12-23T10:00:00Z', () => '23 Dec')).toBe('Last checked 23 Dec');
  });

  it('writes days and moves list items', () => {
    expect(daysText([1, 2, 3, 4, 5, 6])).toBe('Monday to Saturday');
    expect(daysText([1, 3])).toBe('Mon, Wed');
    expect(daysText([1, 2, 3, 4, 5, 6, 7])).toBe('Every day');
    expect(moveItem(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
    expect(keepFieldsFrom('status, items.0.name\n\nexpected')).toEqual(['status', 'items.0.name', 'expected']);
  });
});
