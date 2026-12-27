/**
 * @fileoverview Inline Markdown for publisher HTML: emphasis, links, sub- and
 * superscripts, citation markers as printed, and math from whichever form the page
 * carries it in — MathML (its TeX annotation, its alttext, or the markup linearized, and
 * KaTeX's copy of it), MathJax source scripts, or raw TeX delimiters inside a MathJax
 * container.
 * @module src/formats/html/inline
 */

import {
  COMMENT_NODE,
  childNodes,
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
  formulaImage,
  inlineCode,
  inlineMath,
  link,
  subscript,
  superscript,
} from '../../render/inline.js';
import { mathmlToTex } from '../../xml/mathml.js';
import { localNameOf, parseOrderedXml } from '../../xml/ordered.js';
import { type HtmlContext, isFurniture, nameTokens } from './context.js';
import { BELOW, below } from './subtree.js';

/** Inline Markdown for a list of nodes, spacing intact. */
export function inlineMarkdown(nodes: Node[], ctx: HtmlContext): string {
  let out = '';
  for (const node of nodes) out += inlineNode(node, ctx, false);
  return out;
}

/** Inline Markdown of an element's content, whitespace collapsed. */
export function inlineText(element: Element | null | undefined, ctx: HtmlContext): string {
  return element ? collapseInline(inlineMarkdown(childNodes(element), ctx)) : '';
}

/** A `<script>` holding MathJax source: `math/tex`, `math/tex; mode=display`, or `math/mml`. */
export function isMathScript(element: Element): boolean {
  return tagOf(element) === 'script' && /^math\//i.test(element.getAttribute('type') ?? '');
}

/**
 * TeX for a MathJax source script. MathML source yields its TeX annotation or alttext,
 * else its presentation markup linearized — unless the source declares a DOCTYPE, since
 * each script's parse would start a fresh entity allowance. Source that is not
 * well-formed XML yields nothing.
 */
export function scriptTex(script: Element): string {
  const source = script.textContent ?? '';
  if (!/mml/i.test(script.getAttribute('type') ?? '')) return source.trim();
  const tex = (texAnnotation(source) ?? /alttext\s*=\s*"([^"]*)"/i.exec(source)?.[1])?.trim();
  if (tex || /<!DOCTYPE/i.test(source)) return tex ?? '';
  const parsed = parseOrderedXml(source);
  const math =
    'nodes' in parsed ? parsed.nodes.find((node) => localNameOf(node) === 'math') : undefined;
  return math ? mathmlToTex(math) : '';
}

/** Each `<annotation>` tag in MathML source, read to its `>` or the next `<`. */
const ANNOTATION_TAG = /<annotation[^<>]*/gi;

/**
 * The content of the first `<annotation>` in MathML source whose tag names `x-tex`, up
 * to the next `</annotation>`. Each tag is read once, and the closing tag is searched for
 * once: when there is none after one annotation, there is none after a later one either.
 */
function texAnnotation(source: string): string | undefined {
  for (const tag of source.matchAll(ANNOTATION_TAG)) {
    const content = tag.index + tag[0].length + 1;
    if (source.charAt(content - 1) !== '>' || !/x-tex/i.test(tag[0])) continue;
    const close = /<\/annotation>/gi;
    close.lastIndex = content;
    const end = close.exec(source);
    return end ? source.slice(content, end.index) : undefined;
  }
  return;
}

/** Where delimited TeX can open: `\(`, `\[`, `$$`, and `$`. */
const TEX_OPENER = /\\[([]|\$/g;

/**
 * Text with its delimited TeX as inline math and everything else escaped. Delimiters are
 * `\(…\)`, `\[…\]`, `$$…$$`, and — `singleDollar`, inside a MathJax container — `$…$`
 * with no line break inside; each holds at least one character, and an opener with no
 * closer is text. Each closer is found with one forward search that later openers of its
 * kind reuse, so a run of unclosed openers is read once.
 */
function textWithMath(text: string, singleDollar: boolean): string {
  const found = new Map<string, number>();
  /** The first `closer` at or after `from`, or -1. */
  const closerAt = (closer: string, from: number): number => {
    const known = found.get(closer);
    if (known !== undefined && (known === -1 || known >= from)) return known;
    const at = text.indexOf(closer, from);
    found.set(closer, at);
    return at;
  };
  let out = '';
  let last = 0;
  const opener = new RegExp(TEX_OPENER);
  for (let open = opener.exec(text); open; open = opener.exec(text)) {
    const start = open.index;
    const math = delimitedTex(text, start, singleDollar, closerAt);
    if (!math) {
      opener.lastIndex = start + 1;
      continue;
    }
    out += escapeInline(text.slice(last, start)) + inlineMath(math.tex);
    last = math.end;
    opener.lastIndex = math.end;
  }
  return out + escapeInline(text.slice(last));
}

/** The TeX delimited at `start` and where its closer ends, or undefined when nothing closes it there. */
function delimitedTex(
  text: string,
  start: number,
  singleDollar: boolean,
  closerAt: (closer: string, from: number) => number,
): { end: number; tex: string } | undefined {
  const dollar = text.charAt(start) === '$';
  const next = text.charAt(start + 1);
  const pair = dollar ? (next === '$' ? '$$' : undefined) : next === '(' ? '\\)' : '\\]';
  if (pair) {
    const close = closerAt(pair, start + 3);
    if (close !== -1) return { end: close + 2, tex: text.slice(start + 2, close) };
  }
  if (!singleDollar || !dollar) return;
  // `$…$`: the first `$` after at least one character, with no line break before it.
  const stop = /[$\n]/g;
  stop.lastIndex = start + 1;
  const close = stop.exec(text)?.index;
  if (close === undefined || close === start + 1 || text.charAt(close) !== '$') return;
  return { end: close + 1, tex: text.slice(start + 1, close) };
}

/** True for an element MathJax reads raw TeX from (`span.mathjax-tex`, `.tex2jax_process`). */
function isTexContainer(element: Element): boolean {
  return nameTokens(element.getAttribute('class')).some(
    (token) => token === 'mathjax' || token === 'tex2jax',
  );
}

/**
 * True for a link to an element on this page: `#ref-CR1`, or the page's own path with a
 * fragment (`/articles/s41467-024-44824-z#ref-CR1`), as publishers link citations.
 */
function isInPageLink(link: Element, ctx: HtmlContext): boolean {
  const href = link.getAttribute('href') ?? '';
  const hash = href.indexOf('#');
  if (hash === -1) return false;
  return hash === 0 || ctx.elementIds.has(safeDecode(href.slice(hash + 1)));
}

/** The text of a link from a note or a reference back to where the article cites it: an arrow. */
export const BACK_LINK = /^[↵↩↑^]\uFE0E?$/;

/** A percent-encoded URL or URL part decoded; unchanged when its encoding is malformed. */
export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** A superscript that holds only in-page links (`<sup><a href="#ref-CR12">12</a></sup>`) is a citation. */
function isCitationSup(sup: Element, ctx: HtmlContext): boolean {
  const links = Array.from(sup.querySelectorAll('a[href]'));
  if (links.length === 0 || !links.every((link) => isInPageLink(link, ctx))) return false;
  const outside = Array.from(sup.childNodes)
    .map((node) => (isElement(node) && tagOf(node) === 'a' ? '' : (node.textContent ?? '')))
    .join('');
  return /^[\s,–—\-[\]()]*$/.test(outside);
}

function inlineNode(node: Node, ctx: HtmlContext, inTex: boolean): string {
  if (node.nodeType === TEXT_NODE) {
    const text = node.textContent ?? '';
    // A citation's source ends where the stylesheet spaces it: `<i class="References__source">J. Mol. Biol.</i>215`.
    const lead = /^[\p{L}\p{N}]/u.test(text) && followsSource(node) ? ' ' : '';
    return (
      lead +
      (inTex || text.includes('\\(') || text.includes('\\[') || text.includes('$$')
        ? textWithMath(text, inTex)
        : escapeInline(text))
    );
  }
  if (!isElement(node)) return '';
  const tag = tagOf(node);
  if (tag === 'math') return mathOrText(node);
  if (isMathScript(node)) return inlineMath(scriptTex(node));
  if (isFurniture(node)) return '';
  const tokens = nameTokens(node.getAttribute('class'));
  // MathJax's rendered output; the source script beside it carries the TeX.
  if (tokens.includes('mjx') || /^MathJax/.test(node.getAttribute('class') ?? '')) return '';
  const texHere = inTex || isTexContainer(node);
  const inner = () => {
    let out = '';
    for (const child of childNodes(node)) out += inlineNode(child, ctx, texHere);
    return out;
  };

  if (tag === 'mjx-container') {
    const math = node.querySelector('math');
    return math ? mathOrText(math) : '';
  }
  // Name parts that rely on stylesheet separators: `<span class="surname">Takeuchi</span><span class="given-names">O</span>`.
  // A page that writes its own (`Chesney</span>, <span…`) needs none added.
  if (tokens.includes('surname') && !separatedFromNext(node)) return `${inner()} `;
  const nextPart = nameTokens(node.nextElementSibling?.getAttribute('class') ?? null).at(-1);
  if (
    tokens.at(-1) === 'name' &&
    (nextPart === 'name' || nextPart === 'etal') &&
    !separatedFromNext(node)
  ) {
    return `${inner()}, `;
  }

  switch (tag) {
    case 'b':
    case 'strong':
      return emphasis(inner(), '**');
    case 'i':
    case 'em':
    case 'var':
      return emphasis(inner(), '*');
    case 's':
    case 'strike':
    case 'del':
      return emphasis(inner(), '~~');
    case 'sup': {
      const plain = visibleText(node);
      return superscript(escapeInline(plain), plain, isCitationSup(node, ctx));
    }
    case 'sub': {
      const plain = visibleText(node);
      return subscript(escapeInline(plain), plain);
    }
    case 'a': {
      const href = node.getAttribute('href') ?? '';
      // Cross-references and citations point inside the page; they read as printed. An arrow back from a note is page furniture.
      if (!href || isInPageLink(node, ctx))
        return BACK_LINK.test(textOfElement(node)) ? '' : inner();
      return link(inner(), resolveUrl(href, ctx.baseUrl));
    }
    case 'code':
    case 'kbd':
    case 'samp':
    case 'tt':
      return below(node, ctx).kinds & BELOW.link ? inner() : inlineCode(textOfElement(node));
    case 'br':
      return ' ';
    case 'img':
      return inlineFormulaImage(node, ctx);
    case 'picture':
      return '';
    // Block-shaped elements met inline: keep their words apart.
    case 'div':
    case 'p':
    case 'li':
    case 'td':
    case 'th':
    case 'tr':
    case 'dt':
    case 'dd':
      return ` ${inner()} `;
    default:
      return inner();
  }
}

/** A node's neighbour, past the comments Vue marks its render slots with (`<!--[-->`). */
function sibling(node: Node, side: 'nextSibling' | 'previousSibling'): Node | null {
  let found = node[side];
  while (found && found.nodeType === COMMENT_NODE) found = found[side];
  return found;
}

/** True when text other than whitespace (a page's own `, `) follows an element before the next one. */
function separatedFromNext(element: Element): boolean {
  const next = sibling(element, 'nextSibling');
  return next !== null && next.nodeType === TEXT_NODE && (next.textContent ?? '').trim() !== '';
}

/** True when a text node directly follows an element whose class names a citation's source. */
function followsSource(text: Node): boolean {
  const previous = sibling(text, 'previousSibling');
  return (
    previous !== null &&
    isElement(previous) &&
    nameTokens(previous.getAttribute('class')).includes('source')
  );
}

/** Text a reader sees: screen-reader-only and hidden elements left out, whitespace collapsed. */
function visibleText(element: Element): string {
  const collect = (node: Node): string => {
    if (!isElement(node)) return node.textContent ?? '';
    return isFurniture(node) ? '' : Array.from(node.childNodes).map(collect).join('');
  };
  return collect(element).replace(/\s+/g, ' ').trim();
}

/** Report a formula whose content is not in the page, only an image of it. */
export function warnImageFormula(ctx: HtmlContext, href: string, id: string | undefined): void {
  ctx.diag.warn('math-without-tex', `A formula is published only as an image (${href})`, id);
}

/** An image's address. One loaded lazily keeps it in `data-src`, over a `data:` placeholder in `src`. */
export function imageHref(image: Element | undefined, ctx: HtmlContext): string | undefined {
  const src =
    image?.getAttribute('data-src') ??
    image?.getAttribute('src') ??
    image?.getAttribute('srcset')?.split(/\s+/)[0];
  if (!src || src.startsWith('data:')) return;
  return resolveUrl(src, ctx.baseUrl);
}

/** The address of a formula's image: a `data:` one is the formula itself when the image names no other. */
export function formulaImageHref(image: Element | undefined, ctx: HtmlContext): string | undefined {
  return imageHref(image, ctx) ?? (image?.getAttribute('src') || undefined);
}

/**
 * An image that is a formula's only form, and nothing for any other: it sits in an element
 * whose class names a formula or equation (PLOS's `<span class="inline-formula">`), and
 * that element carries no MathML, math source, or TeX. Such an image is reported once, here.
 */
function inlineFormulaImage(img: Element, ctx: HtmlContext): string {
  const container = formulaContainer(img);
  const href = formulaImageHref(img, ctx);
  if (!container || !href || below(container, ctx).kinds & (BELOW.math | BELOW.mathScript))
    return '';
  warnImageFormula(ctx, href, container.getAttribute('id') ?? undefined);
  return formulaImage(href);
}

/** The nearest of an image's three closest ancestors whose class names a formula or equation. */
export function formulaContainer(img: Element): Element | undefined {
  let element = img.parentElement;
  for (let depth = 0; element && depth < 3; depth++, element = element.parentElement) {
    const tokens = nameTokens(element.getAttribute('class'));
    if (tokens.some((t) => t === 'formula' || t === 'equation')) return element;
  }
  return;
}

function mathOrText(math: Element): string {
  const tex = domMathTex(math);
  return tex ? inlineMath(tex) : escapeInline(textOfElement(math));
}
