/**
 * @fileoverview How the break between two printed lines is closed: with a space, or with
 * none after a hyphen, a dash, or a slash, and with the hyphen left out where it only broke
 * a word. A line's own text can't tell `experi-ment` from `two-layer`, so the words the
 * paper prints inside its lines decide it.
 * @module src/formats/pdf/line-breaks
 */

/** The words a document prints inside its lines, lower-cased, a compound as each two of its parts: `two-layer`. */
export type PrintedWords = ReadonlySet<string>;

/** A word that is part of a web address or a DOI, whole or broken off: `https:/`, `(doi:10.`. */
export const ADDRESS = /https?:|www\.|doi\.org|doi:10\.|\b10\.(?:\d{4,9}\/|$)/i;

/** A word, or several joined by hyphens: the soft and the non-breaking hyphen are a PDF's as often as `-`. */
const COMPOUND = /[\p{L}\p{N}]+(?:[-\u00AD\u2010\u2011][\p{L}\p{N}]+)*/gu;

/** A hyphen, dash, or slash closing a line, with no space before it and not raised or lowered (`NO_3^-`). */
const CLOSING_MARK = /[^\s^_][-\u00AD\u2010\u2011–—/]$/u;

/** What follows a hyphen that ends its own word: `pre- and postnatal`. */
const AFTER_SUSPENDED = /^(?:and|or|to)(?![-\u00AD\u2010\u2011\p{L}\p{N}])/u;

/** A small word that goes on with a hyphen, inside a compound: `signal-to-noise`, `gain-of-function`. */
const INSIDE_COMPOUND = /^(?:and|of|or|the|to)[-\u00AD\u2010\u2011]/;

/** How a break is closed: with nothing, with nothing and the hyphen left out, or with a space. */
export type Closing = 'close' | 'drop' | 'space';

/** The words of `texts` that {@link breakAfter} reads. */
export function printedWords(texts: Iterable<string>): PrintedWords {
  const printed = new Set<string>();
  for (const text of texts) {
    for (const [compound] of text.toLowerCase().matchAll(COMPOUND)) {
      const parts = compound.split(/[-\u00AD\u2010\u2011]/);
      if (parts.length === 1) printed.add(compound);
      for (let i = 1; i < parts.length; i++) printed.add(`${parts[i - 1]}-${parts[i]}`);
    }
  }
  return printed;
}

/**
 * How to close the break between a line ending in `before` and the next, opening in `after`.
 *
 * In 300 papers beside their JATS, a hyphen between lower-case letters broke a word 11 times
 * in 12. One in a compound the paper also prints inside a line, and never prints as one word,
 * was the compound's own every time (894). A hyphen beside a capital or a digit, a dash, and a
 * slash stay as printed, but for a web address that ends in its slash.
 */
export function breakAfter(
  before: string,
  after: string,
  printed: PrintedWords | undefined,
): Closing {
  const next = /^[\p{L}\p{N}]+/u.exec(after)?.[0];
  if (!next || !CLOSING_MARK.test(before.slice(-3))) return 'space';
  const tail = before.slice(before.lastIndexOf(' ') + 1);
  const inAddress = ADDRESS.test(tail);
  if (inAddress && tail.endsWith('/') && !goesOnPastSlash(tail, after)) return 'space';
  if (/[–—/]$/.test(before)) return 'close';
  const word = wordBefore(before, before.length - 1);
  // Two numbers are no word broken: `steps 1-` and `2`, in a paper that prints 12.
  const isWord = /\p{L}$/u.test(word) && /^\p{L}/u.test(next);
  const whole = isWord && printed?.has(`${word}${next}`.toLowerCase());
  const compound = printed?.has(`${word}-${next}`.toLowerCase());
  if (whole && !compound) return 'drop';
  if (AFTER_SUSPENDED.test(after)) return 'space';
  if ((compound && !whole) || INSIDE_COMPOUND.test(after)) return 'close';
  if (inAddress) return 'close';
  return /\p{Ll}$/u.test(word) && /^\p{Ll}/u.test(next) ? 'drop' : 'close';
}

/**
 * Whether an address broken off at a slash goes on in `after`: in a word with a mark or a
 * digit of an address in it, in one that closes the bracket the address opened in, or in
 * the repository's name on GitHub.
 */
function goesOnPastSlash(tail: string, after: string): boolean {
  return (
    /^\S*[-\d/._]/.test(after) ||
    (/^[([]/.test(tail) && /^[^\s([]*[)\]]/.test(after)) ||
    /\bgithub\.com\/[^/]+\/$/i.test(tail)
  );
}

/** The letters and digits that end at `end`, read backwards, so a long text costs no more than its last word. */
function wordBefore(text: string, end: number): string {
  let start = end;
  while (start > 0 && /[\p{L}\p{N}]/u.test(text.charAt(start - 1))) start--;
  return text.slice(start, end);
}
