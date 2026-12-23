/**
 * Words for search, in every language the product speaks (BRD I5).
 *
 * English and other Latin-script words go through the full-text index as before (stemmed, English stop words
 * dropped). Everything else (Hindi, Bengali, Telugu, Tamil and the other Indian scripts, Urdu) is cut into words
 * here, because the database's English word splitter cannot be trusted with combining marks: a word is a run of
 * letters, combining marks and digits, and the joiners some scripts put inside a word are removed so the same word
 * is always spelled the same way. Those words are stored on the chunk (`terms`) and found by exact match.
 *
 * ponytail: the ending is cut off by keeping the first STEM_LENGTH characters of a long word, so "हैदराबाद" finds
 * "हैदराबाद में" and Telugu "హైదరాబాద్‌లో" finds "హైదరాబాద్". Crude, but it needs no dictionary and works the same for
 * every script. Upgrade path: a per-language stemmer (or embeddings, the chunks already have the column) when a
 * language's answers prove too loose or too strict.
 */

/** Characters kept of a long word that is not Latin script. Short enough to drop endings (Tamil இலவசமாக and இலவச meet), long enough to stay specific. */
export const STEM_LENGTH = 4;

const LATIN = /^[A-Za-z0-9]+$/;
export const isLatinWord = (w: string) => LATIN.test(w);

/** The words of a text, lower-cased and in one Unicode form, in the order written. */
export function wordsOf(text: string): string[] {
  const clean = text.normalize('NFC').replace(/[\u200b-\u200d\u2060\ufeff]/g, '').toLowerCase();
  return clean.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

/** A word as it is stored and searched: Latin words as they are, others cut to STEM_LENGTH characters. */
export function stemOf(word: string): string {
  if (isLatinWord(word)) return word;
  const chars = [...word];
  return chars.length > STEM_LENGTH ? chars.slice(0, STEM_LENGTH).join('') : word;
}

/** What a chunk stores in `terms`: its non-Latin words, stemmed, once each. */
export function termsOfText(text: string): string[] {
  return [...new Set(wordsOf(text).filter((w) => !isLatinWord(w) && [...w].length >= 2).map(stemOf))];
}

/** The words of a question for the search: two or more characters, once each, at most 30. */
export function questionTerms(...texts: (string | undefined)[]): string[] {
  const words = texts.flatMap((t) => wordsOf(t ?? '')).filter((w) => [...w].length >= 2).map(stemOf);
  return [...new Set(words)].slice(0, 30);
}
