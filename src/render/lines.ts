/**
 * @fileoverview The Markdown this package writes, read line by line: the container prefix
 * each line sits in, and which lines are a code or display-math block's, where nothing is
 * markup.
 * @module src/render/lines
 */

/** One line of Markdown, past its container prefix. */
export interface MarkdownLine {
  /** The indentation and list markers of its prefix. Quote markers are left out. */
  kept: string;
  /** `open` and `close` are a code or display-math block's fence lines, `verbatim` the lines between. */
  kind: 'close' | 'open' | 'text' | 'verbatim';
  rest: string;
  /** Where {@link rest} starts in the Markdown. */
  start: number;
}

/** A code or display-math block being read: its closing fence and its container prefix. */
interface VerbatimBlock {
  fence: string;
  parts: PrefixPart[];
}

/** One part of a line's container prefix: a quote marker, or the width of indentation or a list marker. */
type PrefixPart = 'quote' | number;

/** A quote marker, a run of indentation, or a list marker (`- `, `12. `), where a line's prefix goes on. */
const PREFIX_PART = /(>) ?|( +)|(?:-|\d{1,9}\.) /y;

/** A code block's opening fence after its prefix, with its language; the closing one is the same backtick run. */
const CODE_FENCE = /^(`{3,})[\w+#.-]{0,32}$/;

/** Every line of `markdown`, a whole rendering: a piece of one can start inside a block. */
export function* markdownLines(markdown: string): Generator<MarkdownLine> {
  let block: VerbatimBlock | undefined;
  let next = 0;
  for (const line of markdown.split('\n')) {
    next += line.length + 1;
    const startOf = (rest: string) => next - 1 - rest.length;
    if (block) {
      const { kept, rest } = insideBlock(line, block.parts);
      const closes = rest === block.fence;
      if (closes) block = undefined;
      yield { kept, kind: closes ? 'close' : 'verbatim', rest, start: startOf(rest) };
      continue;
    }
    const { kept, parts, rest } = containerPrefix(line);
    const fence = CODE_FENCE.exec(rest)?.[1] ?? (rest === '$$' ? rest : undefined);
    if (fence) block = { fence, parts };
    yield { kept, kind: fence ? 'open' : 'text', rest, start: startOf(rest) };
  }
}

/**
 * A line's container prefix — the quotes, list items, and indentation it sits in — and
 * the rest of the line. The indentation and list markers are kept and the quote markers
 * dropped, at every depth.
 */
function containerPrefix(line: string): { kept: string; parts: PrefixPart[]; rest: string } {
  const parts: PrefixPart[] = [];
  const part = new RegExp(PREFIX_PART);
  let kept = '';
  let at = 0;
  for (let match = part.exec(line); match; match = part.exec(line)) {
    at = part.lastIndex;
    if (match[1]) {
      parts.push('quote');
    } else {
      parts.push(match[0].length);
      kept += match[0];
    }
  }
  return { kept, parts, rest: line.slice(at) };
}

/**
 * A line inside a code or display-math block, read against the container prefix of its
 * opening fence: the quote markers of those containers come off, their indentation is
 * kept, and the rest is the block's text as written. A list item's marker stands as
 * indentation on every line after its first.
 */
function insideBlock(line: string, parts: readonly PrefixPart[]): { kept: string; rest: string } {
  let kept = '';
  let at = 0;
  for (const part of parts) {
    if (part === 'quote') {
      if (line.charAt(at) !== '>') break;
      at += line.charAt(at + 1) === ' ' ? 2 : 1;
      continue;
    }
    let width = 0;
    while (width < part && line.charAt(at + width) === ' ') width++;
    kept += line.slice(at, at + width);
    at += width;
    if (width < part) break;
  }
  return { kept, rest: line.slice(at) };
}
