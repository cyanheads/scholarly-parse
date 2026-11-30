/**
 * @fileoverview Headings set letter-spaced (`R E F E R E N C E S`, `AU T H O R CO N T R I B U T I O N S`),
 * as Wiley and some other templates set them: the text layer puts a space between the
 * letters, so the heading matches no known name and its section is read as body text.
 * A line whose letters are spaced out and that spells a known heading reads as that
 * heading.
 * @module src/formats/pdf/letter-spacing
 */

/** Headings a template sets letter-spaced, by their letters with the spaces removed. */
const NAMES = new Map(
  [
    'abbreviations',
    'abstract',
    'acknowledgement',
    'acknowledgements',
    'acknowledgment',
    'acknowledgments',
    'appendix',
    'author contributions',
    'background',
    'competing interests',
    'conclusion',
    'conclusions',
    'conflict of interest',
    'conflict of interest statement',
    'conflicts of interest',
    'data availability',
    'data availability statement',
    'discussion',
    'endnotes',
    'ethics statement',
    'funding',
    'funding information',
    'introduction',
    'keywords',
    'literature cited',
    'material and methods',
    'materials and methods',
    'methods',
    'open research badges',
    'orcid',
    'references',
    'results',
    'results and discussion',
    'supplementary information',
    'supplementary material',
    'supporting information',
  ].map((name) => [name.replaceAll(' ', ''), name]),
);

/** A printed section number before the heading, with the bar some templates set after it (`2 |`). */
const NUMBER = /^((?:\d{1,2}\.)*\d{1,2}\.?)\s*\|?\s+/;

/**
 * The heading a letter-spaced line spells, cased as printed, with its number, or
 * undefined when the line is not letter-spaced or spells no known heading. Letter-spaced
 * means four or more pieces, at least two thirds of them one or two characters long.
 */
export function respaced(text: string): string | undefined {
  const number = NUMBER.exec(text);
  const rest = number ? text.slice(number[0].length) : text;
  const pieces = rest.trim().split(/\s+/);
  if (
    pieces.length < 4 ||
    pieces.filter((piece) => piece.length <= 2).length * 3 < pieces.length * 2
  )
    return;
  const letters = pieces.join('');
  // An appendix carries its own number or letter: `A P P E N D I X 1`.
  const appendix = /^(appendix)(\d{1,2}|[A-Z])$/iu.exec(letters);
  const name = NAMES.get((appendix?.[1] ?? letters).toLowerCase());
  if (!name) return;
  // Each letter keeps the case it was printed in: `A u t h o r C o n t r i b u t i o n s`.
  let printed = 0;
  const cased = [...name]
    .map((char) => (char === ' ' ? char : (letters[printed++] ?? char)))
    .join('');
  return `${number ? `${number[1]} ` : ''}${cased}${appendix ? ` ${appendix[2]}` : ''}`;
}
