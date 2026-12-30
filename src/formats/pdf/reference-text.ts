/**
 * @fileoverview A reference entry's lines joined into its text. A list is set in narrow
 * lines, so its DOIs and links break over them, at a mark that belongs to the address, its
 * PubMed IDs at any digit, and names and page ranges at a hyphen that belongs to them.
 * @module src/formats/pdf/reference-text
 */
import { appendLine, joinLines, lineMarkdown } from './inline.js';
import type { Line } from './layout.js';
import { ADDRESS, breakAfter, type PrintedWords } from './line-breaks.js';

/** A mark an address breaks after. A full stop can also end it, so what follows one is looked at. */
const BREAK_AFTER = /[-/_:=&?%#(]$/;

/** What an address goes on with after a full stop: a word with a digit or slash in it, or one letter. */
const GOES_ON = /^(?:\d|\p{L}[^\s[]*[\d/]|\p{Ll}(?:[.,)]|$))/u;

/** A DOI's prefix and the slash after it: what breaks past them is the DOI's suffix. */
const DOI_PREFIX = /\b10\.\d{4,9}\//;

/** Brackets inside a DOI, ending it so far: `s0300-9084(03)`, but not those around one: `DOI:(10.1234/abc)`. */
const OWN_BRACKETS = /[^\s()]\([^\s()/]*\)$/;

/** What starts a new word whatever comes before it: an identifier's label, or a note of when a page was read. */
const LABEL =
  /^(?:PMC?ID|doi:|https?:|\[|\(?(?:accessed|available|cited|last|retrieved|updated)\b)/i;

/** A line ending in the first digits of a PubMed ID, which has eight at most, and the rest opening the next. */
const PMID_HEAD = /\b(?:PMID:?|Medline:)\s*(\d{1,7})$/i;
const PMID_REST = /^(\d{1,7})[\].,;]?$/;

/** Whether the line `before` breaks off in a PubMed ID that `head`, the next line's first word, finishes. */
function pmidGoesOn(before: string, head: string): boolean {
  const [, start] = PMID_HEAD.exec(before) ?? [];
  const [, rest] = PMID_REST.exec(head) ?? [];
  return start !== undefined && rest !== undefined && start.length + rest.length <= 8;
}

/**
 * Whether an address ending a line with `tail` goes on in `head`, the next line's first word.
 * `inDoi` says that it is a DOI whose prefix is whole.
 */
function addressGoesOn(tail: string, head: string, inDoi: boolean): boolean {
  if (LABEL.test(head)) return false;
  // A DOI's prefix broken off alone, not a volume or a page that is ten.
  if (!inDoi && /(?:^|\D)10\.$/.test(tail)) return /^\d{4,9}\//.test(head);
  if (tail.endsWith('.') || (inDoi && OWN_BRACKETS.test(tail))) return GOES_ON.test(head);
  return BREAK_AFTER.test(tail) || /^[./_-][\p{L}\d]/u.test(head);
}

/** An entry's lines as inline Markdown and as plain text, each break closed as it was opened. */
export function entryText(lines: Line[], printed: PrintedWords): { plain: string; text: string } {
  const plain: string[] = [];
  const marked: string[] = [];
  // Whether the line before ends in an address, which a line of one word can carry on.
  let address = false;
  let inDoi = false;
  let before = '';
  for (const line of lines) {
    const own = line.text;
    const tail = before.slice(before.lastIndexOf(' ') + 1);
    const [head = ''] = own.split(' ', 1);
    const goesOn: boolean = address ? addressGoesOn(tail, head, inDoi) : pmidGoesOn(before, head);
    // An address that ends its line ends there whatever mark it ends in: `https://a.org/en/`.
    const closing = goesOn ? 'close' : address ? 'space' : breakAfter(tail, own, printed);
    appendLine(plain, own, closing);
    appendLine(marked, lineMarkdown(line), closing);
    const last = own.slice(own.lastIndexOf(' ') + 1);
    // A line of one word that goes on with an address is more of it, down to its own end.
    const carries: boolean = goesOn && last === own;
    address = carries || ADDRESS.test(last);
    inDoi = (carries && inDoi) || DOI_PREFIX.test(carries ? tail + last : last);
    before = own;
  }
  // Joined whole, so only the seams between emphasized lines are left to it.
  return { plain: plain.join('').trim(), text: joinLines([marked.join('')]) };
}
