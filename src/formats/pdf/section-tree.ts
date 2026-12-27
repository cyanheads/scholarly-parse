/**
 * @fileoverview Sections as they are read off the page, before their lines become blocks,
 * and how a new one nests under those before it: by its number, else by its heading's style.
 * @module src/formats/pdf/section-tree
 */
import { kindFromTitle } from '../../model/section-kinds.js';
import type { Line } from './layout.js';
import type { HeadingStyle } from './lines.js';
import { bareTitle, DIVIDED_HEADING, KNOWN_HEADING } from './section-names.js';

export interface RawSection {
  depth?: number;
  /** The heading as inline Markdown, its superscripts and subscripts kept. */
  heading: string;
  lines: Line[];
  sections: RawSection[];
  style: HeadingStyle;
  /** The heading's plain text, which its name is matched on. */
  title: string;
}

/** A section under no heading, ranked by `style`: below every heading unless given. */
export function untitled(
  lines: Line[],
  style: HeadingStyle = { bold: false, italic: false, runIn: true, size: 0, upper: false },
): RawSection {
  return { heading: '', lines, sections: [], style, title: '' };
}

/**
 * Whether a heading in style `a` ranks above one in style `b`: on a line of its own where
 * the other runs in, whatever the type of either, since a font's name can leave its weight
 * unsaid; or larger; or as large and bold where the other is not; or in capitals where the
 * other is not; or upright where the other is italic.
 */
export function outranks(a: HeadingStyle, b: HeadingStyle): boolean {
  if (!a.runIn !== !b.runIn) return !a.runIn;
  if (Math.abs(a.size - b.size) > 0.4) return a.size > b.size;
  if (a.bold !== b.bold) return a.bold;
  if (a.upper !== b.upper) return a.upper;
  return !a.italic && b.italic;
}

/** Whether a section is back matter by its heading (acknowledgements, funding, data availability). */
export function isBackMatter(raw: RawSection): boolean {
  return kindFromTitle(bareTitle(raw.title)) !== undefined;
}

/** Nest a section by its depth (from numbering) or, unnumbered, by its heading style. */
export function placeSection(section: RawSection, roots: RawSection[], stack: RawSection[]): void {
  while (stack.length > 0 && !ranksAbove(stack.at(-1) as RawSection, section)) stack.pop();
  const parent = stack.at(-1);
  (parent ? parent.sections : roots).push(section);
  stack.push(section);
}

/**
 * Nest the parts of a paper's methods, results and discussion that are headed in the style
 * of the main sections themselves, as PLOS heads them: only the names tell `Materials and
 * methods` from the `Cell culture` after it. Where methods and results are named in one
 * style, with no numbers, each takes the sections after it in that style up to the next one
 * with a name papers use, and so does a discussion once either has taken one. The reference
 * list is never a part.
 */
export function nestParts(roots: RawSection[], references?: RawSection): RawSection[] {
  const isNamed = (raw: RawSection, name: RegExp) => name.test(bareTitle(raw.title));
  const main = (name: RegExp) => roots.find((raw) => raw.depth === undefined && isNamed(raw, name));
  const [methods, results] = [main(DIVIDED_HEADING.methods), main(DIVIDED_HEADING.results)];
  if (!methods || !results || !isLevel(methods, results)) return roots;
  const discussion = main(DIVIDED_HEADING.discussion);
  const names = [KNOWN_HEADING, ...Object.values(DIVIDED_HEADING)];
  const isPart = (raw: RawSection) =>
    raw !== references &&
    raw.title !== '' &&
    !names.some((name) => isNamed(raw, name)) &&
    isLevel(raw, methods);
  const top: RawSection[] = [];
  let divided: RawSection | undefined;
  let isShared = false;
  for (const raw of roots) {
    // Back matter set among the parts (an ethics statement) is taken out of them.
    if (isBackMatter(raw)) top.push(raw);
    else if (divided && isPart(raw)) {
      divided.sections.push(raw);
      isShared = true;
    } else {
      top.push(raw);
      divided =
        raw === methods || raw === results || (raw === discussion && isShared) ? raw : undefined;
    }
  }
  return top;
}

/**
 * Put back under its section what follows back matter set inside it: `Ethics` among the
 * parts of the methods leaves them, and the part after it would stand at the top level. The
 * section must rank above that part and have a later one level with it, so what follows the
 * back matter closing a paper stays where it is, and the reference list always does.
 */
export function rejoinParts(roots: RawSection[], references?: RawSection): RawSection[] {
  const top: RawSection[] = [];
  // Where the last section of each level stands.
  const lastAt = new Map(roots.map((raw, at) => [levelOf(raw), at]));
  // The last section that is no back matter, and that section once back matter set inside it ends it.
  let before: RawSection | undefined;
  let cut: RawSection | undefined;
  for (const [at, raw] of roots.entries()) {
    if (isBackMatter(raw)) {
      if (before && raw.title && ranksAbove(before, raw)) cut = before;
    } else if (
      cut &&
      raw !== references &&
      ranksAbove(cut, raw) &&
      (lastAt.get(levelOf(cut)) as number) > at
    ) {
      cut.sections.push(raw);
      continue;
    } else {
      before = raw;
      cut = undefined;
    }
    top.push(raw);
  }
  return top;
}

/**
 * A heading's number depth and style as one key, the same for two headings neither of which
 * ranks above the other: sizes are whole half points, so {@link outranks} parts any two that differ.
 */
function levelOf({ depth, style }: RawSection): string {
  return [depth, style.size, style.bold, style.italic, !!style.runIn, style.upper].join();
}

function isLevel(a: RawSection, b: RawSection): boolean {
  return levelOf(a) === levelOf(b);
}

/** Whether a section ranks above another: by number where both have one, else by style. */
function ranksAbove(a: RawSection, b: RawSection): boolean {
  return a.depth !== undefined && b.depth !== undefined
    ? a.depth < b.depth
    : outranks(a.style, b.style);
}
