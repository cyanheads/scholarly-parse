/**
 * @fileoverview A reference entry's lines joined into its text. A list is set in narrow
 * lines, so its DOIs and links break over them, at a mark that belongs to the address, and
 * so do names and page ranges, at a hyphen that belongs to them.
 * @module src/formats/pdf/reference-text
 */
import { appendLine, joinLines, lineMarkdown } from './inline.js';
import type { Line } from './layout.js';
import { ADDRESS, breakAfter, type PrintedWords } from './line-breaks.js';

/** A mark an address breaks after. A full stop can also end it, so what follows one is looked at. */
const BREAK_AFTER = /[-/_:=&?%#(]$/;

/** What an address goes on with after a full stop: a word with a digit or slash in it, or one letter. */
const GOES_ON = /^(?:\d|\p{L}[^\s[]*[\d/]|\p{Ll}(?:[.,)]|$))/u;

/** An identifier's label, which starts a new word whatever comes before it. */
const LABEL = /^(?:PMC?ID|doi:|https?:)/i;

/** Whether an address ending a line with `tail` goes on in `head`, the next line's first word. */
function addressGoesOn(tail: string, head: string): boolean {
  if (LABEL.test(head)) return false;
  // A DOI's prefix broken off alone, not a volume or a page that is ten.
  if (/(?:^|\D)10\.$/.test(tail)) return /^\d{4,9}\//.test(head);
  if (tail.endsWith('.')) return GOES_ON.test(head);
  return BREAK_AFTER.test(tail) || /^[./_-][\p{L}\d]/u.test(head);
}

/** An entry's lines as inline Markdown and as plain text, each break closed as it was opened. */
export function entryText(lines: Line[], printed: PrintedWords): { plain: string; text: string } {
  const plain: string[] = [];
  const marked: string[] = [];
  // Whether the line before ends in an address, which a line of one word can carry on.
  let address = false;
  let before = '';
  for (const line of lines) {
    const own = line.text;
    const tail = before.slice(before.lastIndexOf(' ') + 1);
    const [head = ''] = own.split(' ', 1);
    const goesOn: boolean = address && addressGoesOn(tail, head);
    const closing = goesOn ? 'close' : breakAfter(tail, own, printed);
    appendLine(plain, own, closing);
    appendLine(marked, lineMarkdown(line), closing);
    address = ADDRESS.test(own.slice(own.lastIndexOf(' ') + 1)) || (goesOn && !own.includes(' '));
    before = own;
  }
  // Joined whole, so only the seams between emphasized lines are left to it.
  return { plain: plain.join('').trim(), text: joinLines([marked.join('')]) };
}
