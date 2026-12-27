/**
 * @fileoverview State one publisher-HTML parse carries, and the rules for what on a
 * page is furniture rather than article: navigation, toolbars, download and share
 * widgets, recommendations, hidden duplicates, and embedded media controls.
 * @module src/formats/html/context
 */

import { tagOf } from '../../html/dom.js';
import type { DiagnosticsCollector } from '../../model/diagnostics.js';
import type { Footnote } from '../../model/document.js';
import type { GridBudget } from '../../model/table-grid.js';
import type { NamedFor } from './box-names.js';
import type { Below, OwnText, TextFacts } from './subtree.js';

export interface HtmlContext {
  baseUrl: string | undefined;
  diag: DiagnosticsCollector;
  /** Every element ID on the page, so a fragment link is matched to its target once. */
  elementIds: ReadonlySet<string>;
  footnotes: Footnote[];
  /** What the document's tables may still repeat and hold. */
  gridBudget: GridBudget;
  sectionIds: Set<string>;
  /** What each element's subtree holds, read once per element however many walks ask. */
  subtrees: SubtreeFacts;
}

/** Facts about elements and their subtrees (`subtree.ts`, `box-names.ts`), filled in as the walks ask for them. */
export interface SubtreeFacts {
  below: Map<Element, Below>;
  /** What each element's classes and ID say it is. */
  names: Map<Element, NamedFor>;
  own: Map<Element, OwnText>;
  /** The text of the elements whose text was read past the cap, by owner. */
  plain: Map<Element, string>;
  /** The TeX each `<math>` or math script read gives. */
  tex: Map<Element, string>;
  text: Map<Element, TextFacts>;
}

/** Fresh, empty subtree facts for one parse. */
export function createSubtreeFacts(): SubtreeFacts {
  return {
    below: new Map(),
    names: new Map(),
    own: new Map(),
    plain: new Map(),
    tex: new Map(),
    text: new Map(),
  };
}

const FURNITURE_TAGS: ReadonlySet<string> = new Set([
  'aside',
  'audio',
  'button',
  'canvas',
  'dialog',
  'embed',
  'footer',
  'form',
  'head',
  'iframe',
  'input',
  'label',
  'link',
  'menu',
  'meta',
  'nav',
  'noscript',
  'object',
  'script',
  'select',
  'style',
  'svg',
  'template',
  'textarea',
  'title',
  'video',
]);

const FURNITURE_ROLES: ReadonlySet<string> = new Set([
  'alertdialog',
  'banner',
  'complementary',
  'contentinfo',
  'dialog',
  'menu',
  'menubar',
  'navigation',
  'search',
  'tablist',
  'toolbar',
  'tooltip',
]);

/**
 * Words that mark an element as page furniture when one appears as a token of its class
 * or ID (`figure-inline-download`, `c-article-metrics-bar`, `sr-only`). {@link isHidden}
 * reads `hide`, which can hold for one kind of screen alone.
 */
const FURNITURE_TOKENS: ReadonlySet<string> = new Set([
  'ad',
  'ads',
  'advert',
  'advertisement',
  'altmetric',
  'banner',
  'breadcrumb',
  'breadcrumbs',
  'carousel',
  'comment',
  'comments',
  'consent',
  'cookie',
  'cookies',
  'download',
  'downloads',
  'dropdown',
  'masthead',
  'metrics',
  'modal',
  'nav',
  'newsletter',
  'offscreen',
  'popover',
  'popup',
  'promo',
  'recommendations',
  'recommended',
  'related',
  'save',
  'share',
  'sharing',
  'sidebar',
  'social',
  'sr',
  'subscribe',
  'toolbar',
  'tooltip',
  'visually',
]);

/** A class or ID split into lowercase word tokens: `c-article-metrics-bar`, `ArticleTable__header`. */
export function nameTokens(value: string | null): string[] {
  if (!value) return [];
  return value
    .split(/\s+/)
    .flatMap((name) => name.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s_:-]+/))
    .filter(Boolean)
    .map((token) => token.toLowerCase());
}

/** First words of a name for what a region has or lacks, not for what it is: `has_sidebar`, `no-sidebar`. */
const HAVING: ReadonlySet<string> = new Set(['has', 'no', 'with', 'without']);

/** The word tokens of each class or ID in `names`, those for what a region has or lacks left out. */
export function boxNames(names: Iterable<string | null>): string[][] {
  return Array.from(names, nameTokens).filter(
    ([first]) => first !== undefined && !HAVING.has(first),
  );
}

/** Words for where a `hide-on-…` class hides an element: a place a reader at a desktop screen is not, or that screen. */
const ELSEWHERE: ReadonlySet<string> = new Set([
  'mobile',
  'phone',
  'print',
  'sm',
  'small',
  'tablet',
  'xs',
]);
const DESKTOP: ReadonlySet<string> = new Set(['desktop', 'large', 'lg', 'md', 'xl']);

/**
 * True when a class or ID with the word `hide` hides the element on a desktop screen.
 * One that names a phone, tablet, or print alone (Copernicus sets whole sections in
 * `hide-on-mobile-soft`) leaves it to be read there.
 */
function isHidden(element: Element): boolean {
  return [...element.classList, element.getAttribute('id')].some((name) => {
    const words = nameTokens(name);
    if (!words.includes('hide')) return false;
    return !words.some((word) => ELSEWHERE.has(word)) || words.some((word) => DESKTOP.has(word));
  });
}

/**
 * True for an element that is page furniture and never article content, a "back to top"
 * link (`pane-highwire-back-to-top`, `backToTop`) among them.
 */
export function isFurniture(element: Element): boolean {
  if (FURNITURE_TAGS.has(tagOf(element))) return true;
  const role = element.getAttribute('role');
  if (role && FURNITURE_ROLES.has(role)) return true;
  if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') return true;
  if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(element.getAttribute('style') ?? ''))
    return true;
  if (element.classList.contains('hidden')) return true;
  const tokens = boxNames([...element.classList, element.getAttribute('id')]).flat();
  return (
    tokens.some((token) => FURNITURE_TOKENS.has(token)) ||
    (tokens.includes('hide') && isHidden(element)) ||
    ` ${tokens.join(' ')} `.includes(' back to top ')
  );
}
