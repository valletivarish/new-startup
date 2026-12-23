/** How a number, a spreadsheet cell and a CSV we write are read (G3, G5, G7, G2). */

import { describe, expect, it } from 'vitest';

import { normalizeContactPhone } from '../src/contacts/contact-phone.js';
import { detectDelimiter, parseDelimited } from '../src/contacts/delimited.js';
import { readPerson, toFieldValue, toTag, type FieldDef } from '../src/contacts/contact-values.js';
import { firstFileOf } from '../src/contacts/contact-imports.controller.js';
import { csvCell } from '../src/privacy/export.js';

describe('normalizeContactPhone', () => {
  it('turns the three ways of writing one number into the same stored number', () => {
    for (const raw of ['+91 98765 43210', '09876543210', '9876543210', '91 98765-43210']) {
      expect(normalizeContactPhone(raw)).toEqual({ e164: '+919876543210', callable: true, warning: null });
    }
  });

  it('saves a number outside India but marks it not callable', () => {
    expect(normalizeContactPhone('+1 415 555 0132')).toEqual({ e164: '+14155550132', callable: false, warning: null });
  });

  it('warns about a number that looks like a landline and does not block it', () => {
    expect(normalizeContactPhone('2212345678')).toMatchObject({ e164: '+912212345678', callable: true, warning: 'landline' });
    expect(normalizeContactPhone('4012345678')).toMatchObject({ warning: 'landline' });
  });

  it('refuses what is not a number', () => {
    for (const raw of ['', 'abc', '12345', '1234567890', '+91 0 9000123456', '98765 4321', '=1+1']) {
      expect(normalizeContactPhone(raw), raw).toBeNull();
    }
  });
});

describe('parseDelimited', () => {
  it('reads quotes, doubled quotes, line breaks inside a cell and a leading byte-order mark', () => {
    const rows = parseDelimited('\uFEFFName,Note\r\n"Rao, Asha","said ""hi""\nthen left"\r\n\r\nBela,\r\n', ',');
    expect(rows).toEqual([['Name', 'Note'], ['Rao, Asha', 'said "hi"\nthen left'], ['Bela', '']]);
  });

  it('finds the separator from the heading line, or the .tsv name', () => {
    expect(detectDelimiter('a\tb\tc\n1,2,3')).toBe('\t');
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('"a,b",c\n1,2')).toBe(',');
    expect(detectDelimiter('a,b', 'people.tsv')).toBe('\t');
  });
});

describe('values', () => {
  const plan: FieldDef = { key: 'plan', label: 'Plan', type: 'choice', options: ['Gold', 'Basic'] };
  const defs = new Map<string, FieldDef>([['plan', plan], ['age', { key: 'age', label: 'Age', type: 'number', options: [] }]]);

  it('treats Hot and " hot " as one tag and refuses a 41-character one', () => {
    expect(toTag(' Hot ')).toBe('hot');
    expect(toTag('x'.repeat(41))).toEqual({ error: expect.stringContaining('40') });
  });

  it('reads each field by its type', () => {
    expect(toFieldValue(plan, 'gold')).toEqual({ value: 'Gold' });
    expect(toFieldValue(plan, 'Silver')).toHaveProperty('error');
    expect(toFieldValue({ key: 'd', label: 'D', type: 'date', options: [] }, '31/12/2026')).toEqual({ value: '2026-12-31' });
    expect(toFieldValue({ key: 'd', label: 'D', type: 'date', options: [] }, '2026-02-30')).toHaveProperty('error');
    expect(toFieldValue({ key: 'b', label: 'B', type: 'boolean', options: [] }, 'Yes')).toEqual({ value: true });
  });

  it('lists every problem in plain words and leaves a blank cell out without a problem', () => {
    const { person, problems } = readPerson(
      { name: 'Asha', phone: '98765 43210', email: 'abc', language: 'Klingon', timeZone: 'Mars/Base', tags: ['Hot', 'x'.repeat(41)], fields: { plan: 'Gold', age: 'old', nope: 'x' } },
      defs,
    );
    expect(person).toMatchObject({ name: 'Asha', email: null, language: null, timeZone: null, tags: ['hot'], fields: { plan: 'Gold' } });
    expect(problems).toHaveLength(6);
    expect(problems.join(' ')).toMatch(/Email doesn’t look right/);
    expect(readPerson({ name: 'A', phone: '', email: '', fields: { plan: '' } }, defs).problems).toEqual([]);
  });

  it('accepts a language by code or by name, and a real time zone', () => {
    const { person } = readPerson({ language: 'Hindi', timeZone: 'Asia/Kolkata' }, defs);
    expect(person).toMatchObject({ language: 'hi', timeZone: 'Asia/Kolkata' });
  });
});

describe('a spreadsheet upload', () => {
  it('takes the file out of a multipart body', () => {
    const body = Buffer.from('--XX\r\nContent-Disposition: form-data; name="note"\r\n\r\nhi\r\n--XX\r\nContent-Disposition: form-data; name="file"; filename="p.csv"\r\nContent-Type: text/csv\r\n\r\nName,Phone\r\nAsha,98765 43210\r\n--XX--\r\n');
    expect(firstFileOf(body, 'multipart/form-data; boundary=XX')).toEqual({ fileName: 'p.csv', text: 'Name,Phone\r\nAsha,98765 43210' });
    expect(firstFileOf(Buffer.from('nothing'), 'multipart/form-data; boundary=XX')).toBeNull();
  });
});

describe('a CSV we write', () => {
  it('makes a cell that a spreadsheet would run as a formula safe', () => {
    for (const cell of ['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\tx']) expect(csvCell(cell), cell).toMatch(/^'/);
    expect(csvCell('+91 98765 43210')).toBe('+91 98765 43210');
    expect(csvCell('a,b')).toBe('"a,b"');
  });
});
