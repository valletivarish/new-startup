import { describe, expect, it } from 'vitest';
import { changeWords, matchWords, pageWords, nameForFile, questionCountWords, websiteStateWords } from './words';

describe('knowledge words', () => {
  it('says how well a passage matches, in a word and a number', () => {
    expect(matchWords(0.82)).toBe('Strong match, 82 out of 100');
    expect(matchWords(0.5)).toBe('Fair match, 50 out of 100');
    expect(matchWords(0.1)).toBe('Weak match, 10 out of 100');
    expect(matchWords(7)).toBe('Strong match, 100 out of 100');
  });
  it('names a page only when there is one', () => {
    expect(pageWords(3)).toBe('Page 3');
    expect(pageWords(null)).toBeNull();
  });
  it('says what happened in a version', () => {
    expect(changeWords({ change: 'added', restoredFrom: null })).toBe('Added');
    expect(changeWords({ change: 'restored', restoredFrom: 1 })).toBe('Restored from version 1');
    expect(changeWords({ change: 'reread', restoredFrom: null })).toBe('Read again');
    expect(changeWords({ change: 'refreshed', restoredFrom: null })).toBe('Refreshed');
  });
  it('says where a website read is', () => {
    expect(websiteStateWords({ status: 'reading', pagesRead: 0 })).toBe('Reading your website');
    expect(websiteStateWords({ status: 'reading', pagesRead: 3 })).toBe('Reading your website: 3 pages so far');
    expect(websiteStateWords({ status: 'reading', pagesRead: 1 })).toContain('1 page so far');
    expect(websiteStateWords({ status: 'ready', pagesRead: 4 })).toBe('Ready');
  });
  it('counts questions against the limit', () => {
    expect(questionCountWords(1)).toBe('1 of 500 question');
    expect(questionCountWords(12)).toBe('12 of 500 questions');
  });
  it('makes the name end like the new file', () => {
    expect(nameForFile('price list.pdf', 'new.docx')).toBe('price list.docx');
    expect(nameForFile('v1.2', 'a.txt')).toBe('v1.2.txt');
    expect(nameForFile('a.pdf', 'b')).toBe('a.pdf');
  });
});
