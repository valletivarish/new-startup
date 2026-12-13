/** A legal page as data: plain strings, so one scan can find any unfilled founder note. */
export type Block = string | { list: readonly string[] };
export interface LegalSection {
  id: string;
  title: string;
  blocks: readonly Block[];
}
export interface LegalDoc {
  title: string;
  description: string;
  intro: readonly string[];
  sections: readonly LegalSection[];
}

/** An item only the founder can supply. Any of these left in a doc keeps the page unpublished. */
export const founder = (what: string) => `[[FOUNDER: ${what}]]`;
export const PLACEHOLDER = /\[\[FOUNDER:/;

export const LAST_UPDATED = '13 December 2026';
