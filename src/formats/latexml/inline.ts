/**
 * @fileoverview Inline Markdown for LaTeXML HTML: fonts, links, cross-references and
 * citations as printed, footnotes collected with their mark left in place, and math as
 * the TeX LaTeXML keeps beside every MathML tree, else the MathML linearized.
 * @module src/formats/latexml/inline
 */

import {
  childNodes,
  childWhere,
  hasClass,
  isElement,
  resolveUrl,
  TEXT_NODE,
  tagOf,
  textOfElement,
} from '../../html/dom.js';
import { domMathTex } from '../../html/math.js';
import { escapeInline } from '../../render/escape.js';
import {
  collapseInline,
  emphasis,
  inlineCode,
  inlineMath,
  link,
  subscript,
  superscript,
} from '../../render/inline.js';
import { type LatexmlContext, SKIP_TAGS } from './context.js';
import { hasContent, textInLine, warnDrawing } from './drawings.js';

/** Inline Markdown for a list of nodes, spacing intact. */
export function inlineMarkdown(nodes: Node[], ctx: LatexmlContext): string {
  let out = '';
  for (const node of nodes) out += inlineNode(node, ctx);
  return out;
}

/** Inline Markdown of an element's content, whitespace collapsed. */
export function inlineText(element: Element | null | undefined, ctx: LatexmlContext): string {
  return element ? inlineRun(childNodes(element), ctx) : '';
}

/**
 * Inline Markdown for a list of nodes as one finished run: whitespace collapsed, and the
 * seams between separately escaped pieces repaired.
 */
export function inlineRun(nodes: Node[], ctx: LatexmlContext): string {
  return collapseInline(inlineMarkdown(nodes, ctx));
}

function inlineNode(node: Node, ctx: LatexmlContext): string {
  if (node.nodeType === TEXT_NODE) return escapeInline(node.textContent ?? '');
  if (!isElement(node)) return '';
  const tag = tagOf(node);
  if (SKIP_TAGS.has(tag)) return '';
  const inner = () => inlineMarkdown(childNodes(node), ctx);

  if (tag === 'math') return inlineMath(domMathTex(node));
  if (tag === 'svg') {
    const pieces = textInLine(node);
    if (!pieces && hasContent(node)) warnDrawing(node, ctx);
    return (pieces ?? []).map((piece) => inlineMarkdown(childNodes(piece), ctx)).join(' ');
  }
  // LaTeXML's marker for a macro it could not expand holds only the macro's name
  // (`\argmax`, `{inparablank}`); the content around it is converted as usual.
  if (hasClass(node, 'ltx_ERROR')) return '';
  if (hasClass(node, 'ltx_note')) {
    // Other note roles (thanks, affiliation and license notices, venue lines) are front matter.
    return hasClass(node, 'ltx_role_footnote') || hasClass(node, 'ltx_role_endnote')
      ? footnote(node, ctx)
      : '';
  }
  if (hasClass(node, 'ltx_font_bold') || tag === 'b' || tag === 'strong')
    return emphasized(node, '**', ctx);
  if (
    hasClass(node, 'ltx_font_italic') ||
    hasClass(node, 'ltx_emph') ||
    tag === 'em' ||
    tag === 'i'
  ) {
    return emphasized(node, '*', ctx);
  }
  if ((hasClass(node, 'ltx_font_typewriter') && tag !== 'a') || tag === 'code' || tag === 'tt') {
    // A typewriter link (`\url` sets its anchor in typewriter) keeps its link; typewriter text is code.
    return node.querySelector('a[href]') ? inner() : inlineCode(textOfElement(node));
  }

  switch (tag) {
    case 'sup':
      return superscript(escapeInline(textOfElement(node)), textOfElement(node), false);
    case 'sub':
      return subscript(escapeInline(textOfElement(node)), textOfElement(node));
    case 'a': {
      // A BibTeX `doi` field holding a whole URL comes out as `https://dx.doi.org/https://doi.org/10.…`.
      const href = (node.getAttribute('href') ?? '').replace(
        /^https?:\/\/(?:dx\.)?doi\.org\/(?=https?:\/\/)/i,
        '',
      );
      // Cross-references and citations point inside the page; they read as printed.
      if (!href || href.startsWith('#')) return inner();
      // `\url{example.org}` with no scheme is an address as written, not a path on the page.
      if (hasClass(node, 'ltx_url') && !/^[a-z][a-z\d+.-]*:/i.test(href))
        return inlineCode(textOfElement(node));
      return link(inner(), resolveUrl(href, ctx.baseUrl));
    }
    case 'br':
      return ' ';
    case 'img':
      return '';
    // Block-shaped elements met in an inline context (a tabular nested in a table
    // cell): space them so their words do not run together.
    case 'tr':
    case 'td':
    case 'th':
    case 'p':
    case 'div':
    case 'li':
      return ` ${inner()} `;
    default:
      return inner();
  }
}

/** The class of text set back to the plain face inside each kind of emphasis: `{\bfseries A. \mdseries B}` nests B in A. */
const PLAIN_FACE = { '*': 'ltx_font_upright', '**': 'ltx_font_medium' } as const;

/** What reads as emphasis of its own. */
const EMPHASIZED = '.ltx_font_bold, .ltx_font_italic, .ltx_emph, b, em, i, strong';

/** An element's content between emphasis markers, but for the parts straight in it that are set back to the plain face. */
function emphasized(element: Element, marker: '*' | '**', ctx: LatexmlContext): string {
  let out = '';
  let run: Node[] = [];
  const flush = () => {
    if (run.length > 0) out += emphasis(inlineMarkdown(run, ctx), marker);
    run = [];
  };
  for (const child of childNodes(element)) {
    if (isElement(child) && hasClass(child, PLAIN_FACE[marker]) && standsApart(child)) {
      flush();
      out += inlineNode(child, ctx);
    } else run.push(child);
  }
  flush();
  return out;
}

/**
 * Whether a part set back to the plain face can be written outside the emphasis around it.
 * Code looks the same inside it, and emphasis in the part needs a space on each side: the
 * markers of two spans that touch read as one run.
 */
function standsApart(part: Element): boolean {
  if (hasClass(part, 'ltx_font_typewriter')) return false;
  if (!part.matches(EMPHASIZED) && !part.querySelector(EMPHASIZED)) return true;
  const spaced = (inside: string, outside: string) => /\s/.test(inside) || /\s/.test(outside);
  return (
    spaced(edgeOf(part, 'firstChild'), edgeOf(part.previousSibling, 'lastChild')) &&
    spaced(edgeOf(part, 'lastChild'), edgeOf(part.nextSibling, 'firstChild'))
  );
}

/** The character at one end of a node's text, a space where it has none. */
function edgeOf(node: Node | null, side: 'firstChild' | 'lastChild'): string {
  let at = node;
  while (at?.[side]) at = at[side];
  return (at?.textContent ?? '').at(side === 'firstChild' ? 0 : -1) ?? ' ';
}

/**
 * A footnote: its content collected into the document's footnotes, its mark left as a
 * superscript. LaTeXML repeats the mark inside the content; that copy is dropped.
 */
function footnote(note: Element, ctx: LatexmlContext): string {
  const mark = textOfElement(childWhere(note, (child) => hasClass(child, 'ltx_note_mark')));
  const content = note.querySelector('.ltx_note_content');
  if (content) {
    const parts = childNodes(content).filter(
      (child) =>
        !isElement(child) || !(hasClass(child, 'ltx_note_mark') || hasClass(child, 'ltx_tag_note')),
    );
    const text = inlineRun(parts, ctx);
    const id = note.getAttribute('id') ?? undefined;
    if (text) ctx.footnotes.push({ ...(id && { id }), ...(mark && { label: mark }), text });
  }
  return mark ? superscript(escapeInline(mark), mark, false) : '';
}
