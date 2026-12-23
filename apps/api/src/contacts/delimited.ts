/** A spreadsheet saved as CSV or TSV: quotes, doubled quotes and line breaks inside a cell are handled. */

export type Delimiter = ',' | '\t' | ';';

/** The separator the header line uses most (outside quotes); a .tsv name decides for itself. */
export function detectDelimiter(text: string, fileName = ''): Delimiter {
  if (/\.tsv$/i.test(fileName)) return '\t';
  let quoted = false;
  const counts: Record<Delimiter, number> = { ',': 0, '\t': 0, ';': 0 };
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && ch in counts) counts[ch as Delimiter] += 1;
  }
  return counts['\t'] > counts[','] && counts['\t'] >= counts[';'] ? '\t' : counts[';'] > counts[','] ? ';' : ',';
}

/** Rows of cells. Blank lines are dropped; a leading byte-order mark is ignored. */
export function parseDelimited(input: string, delimiter: Delimiter): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    cell = '';
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      endRow();
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

/** The reverse of parseDelimited, for rewriting a saved file: cells are quoted when they need it and never otherwise changed. */
export function toDelimited(rows: readonly (readonly string[])[], delimiter: Delimiter): string {
  const cell = (c: string) => (c.includes(delimiter) || /["\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return rows.map((r) => r.map(cell).join(delimiter)).join('\r\n');
}
