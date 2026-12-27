/**
 * @fileoverview Inline Markdown written into a GFM table cell. GFM splits a row at its pipes
 * before it reads any markup, code spans included, and takes a pipe as text only after an
 * odd run of backslashes. What that backslash then reads as depends on where the pipe
 * stands, so each construct has its own way to hold one.
 * @module src/render/table-cell
 */
import { bareUrlEnd, bareUrlStarts } from './bare-url.js';
import { codeSpan, foldLineBreaks } from './escape.js';
import {
  autolinkAt,
  codeSpanAt,
  codeSpanCloser,
  destinationEnd,
  ESCAPABLE,
  unescapedDollar,
  unpadCode,
} from './scan.js';

/** A pipe, an escape, a link's brackets, or what can start code, math, or a URL. */
const IN_CELL = /[\\|`<$[\]]|https?:\/\/|www\./gi;

/** A pipe no backslash escapes, or a backslash with the character it stands before. */
const PIPE_OR_ESCAPE = /\||\\[\s\S]/g;

/**
 * Finished inline Markdown as one table cell: line breaks folded into spaces, and no pipe
 * GFM would split the row at, so the row has the cells written and each reads as its
 * Markdown does elsewhere. A pipe in text is escaped, unless a backslash already escapes it.
 * Code and TeX can hold a backslash of their own before a pipe ({@link codeInCell},
 * {@link texInCell}). In a URL a pipe is percent-encoded, as `escapeUrl` encodes a
 * parenthesis: an autolink or a bare URL would take the backslash as part of the address.
 * Reads the text once.
 */
export function tableCell(markdown: string): string {
  const cell = foldLineBreaks(markdown);
  if (!cell.includes('|')) return cell;
  const codeSpanEnd = codeSpanCloser(cell);
  const special = new RegExp(IN_CELL);
  let mathCloses = true;
  /** The `[` GFM has read and not yet closed: no bare URL links inside one. */
  let labels = 0;
  let out = '';
  let at = 0;
  for (let found = special.exec(cell); found; found = special.exec(cell)) {
    const start = found.index;
    let end = start + 1;
    let write: ((span: string) => string) | undefined;
    switch (found[0]) {
      case '\\':
        if (ESCAPABLE.test(cell.charAt(end))) end++;
        break;
      case '|':
        write = escapePipes;
        break;
      case '`':
        end = codeSpanAt(cell, start, codeSpanEnd).end;
        write = codeInCell;
        break;
      case '$': {
        const close = mathCloses ? unescapedDollar(cell, end) : -1;
        if (close === -1) mathCloses = false;
        if (close > end) {
          end = close + 1;
          write = texInCell;
        }
        break;
      }
      case '<':
        end = autolinkAt(cell, start)?.end ?? end;
        write = encodePipes;
        break;
      case '[':
        labels++;
        break;
      case ']':
        labels = Math.max(0, labels - 1);
        end = destinationEnd(cell, start) ?? end;
        write = encodePipes;
        break;
      default:
        if (labels > 0 || !bareUrlStarts(cell, start)) break;
        end = Math.max(end, bareUrlEnd(cell, start));
        write = encodePipes;
    }
    if (write) {
      out += cell.slice(at, start) + write(cell.slice(start, end));
      at = end;
    }
    special.lastIndex = end;
  }
  return out + cell.slice(at);
}

function encodePipes(url: string): string {
  return url.replaceAll('|', '%7C');
}

/** Markdown with a backslash before each pipe that has none escaping it. */
function escapePipes(markdown: string): string {
  return markdown.replace(PIPE_OR_ESCAPE, (token) => (token === '|' ? '\\|' : token));
}

/**
 * A code span, fences included, in a cell. GFM takes the escape off a pipe in code, but a
 * backslash the code itself has before the pipe would pair with the escape's, and code
 * cannot hold one more to part them. So a pipe after an odd run of backslashes stands
 * between two spans, as escaped text: `` `a\`\|`b` `` for the code `a\|b`.
 */
function codeInCell(span: string): string {
  const fence = span.length - span.replace(/^`+/, '').length;
  const code = unpadCode(span.slice(fence, -fence));
  const parts: string[] = [];
  let at = 0;
  for (const { 0: token, index } of code.matchAll(PIPE_OR_ESCAPE)) {
    if (token !== '\\|') continue;
    parts.push(codeSpan(code.slice(at, index + 1)));
    at = index + token.length;
  }
  if (at === 0) return escapePipes(span);
  parts.push(at < code.length ? codeSpan(code.slice(at)) : '');
  return parts.map(escapePipes).join('\\|');
}

/**
 * Inline math, dollars included, in a cell. TeX's `\|`, whose backslash would pair with the
 * escape's, is written as the control word for the same bar, `\Vert`, which a letter after
 * it (or `@`, which KaTeX reads as one) needs a space from. A plain pipe is escaped, as
 * anywhere in a row, not written `\vert`, which a column specification (`{c|c}`) cannot
 * hold.
 */
function texInCell(math: string): string {
  return math.replace(PIPE_OR_ESCAPE, (token, at: number) => {
    if (token === '|') return '\\|';
    if (token !== '\\|') return token;
    return /[A-Za-z@]/.test(math.charAt(at + token.length)) ? '\\Vert ' : '\\Vert';
  });
}
