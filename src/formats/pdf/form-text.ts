/**
 * @fileoverview Text a page draws outside its clip, which never shows. MDPI embeds a figure
 * as a form XObject holding a whole page of the manuscript's text, and the form's box clips
 * all but the figure: pdf.js returns the clipped text too, so the body reads twice. It does
 * not say what drew a run, so a run is judged by its font: it is hidden when every clip the
 * page sets that font under leaves out all the run's glyphs can cover. Another form's box
 * around the run says nothing, since a page can embed one manuscript page for each of its
 * figures.
 * @module src/formats/pdf/form-text
 */
import { type Box, type StateOps, walkOperators } from './operators.js';

/** The pdf.js operator codes this module reads. */
export interface FormOps extends StateOps {
  setFont: number;
}

/** Whether a run, by its font and the box its glyphs can cover, is clipped from the page. */
export type HiddenTest = (fontName: string, area: Box) => boolean;

/**
 * Distinct clips a font is judged by; one set under more could show anywhere, and its text is
 * kept. It bounds the checks a crafted page of many clips and many runs can ask for (the
 * densest of 4,700 pages of papers sets a font under 149).
 */
const MAX_CLIPS = 500;

/** Whether `area` lies wholly outside `clip`, or `clip` leaves nothing (its sides cross). */
function outside(area: Box, clip: Box): boolean {
  return (
    area.right < clip.left ||
    area.left > clip.right ||
    area.top < clip.bottom ||
    area.bottom > clip.top ||
    clip.right < clip.left ||
    clip.top < clip.bottom
  );
}

/** The test for a page's operator list, or undefined when it sets every font somewhere unclipped. */
export function hiddenFormText(
  fnArray: number[],
  argsArray: unknown[][],
  ops: FormOps,
): HiddenTest | undefined {
  /** Each font's clips, keyed by their sides; `null` for a font that could show anywhere. */
  const clips = new Map<string, Map<string, Box> | null>();
  const setFont = (name: string, clip: Box | undefined) => {
    const known = clips.get(name);
    if (known === null) return;
    if (!clip || (known && known.size >= MAX_CLIPS)) {
      clips.set(name, null);
      return;
    }
    const key = `${clip.left} ${clip.bottom} ${clip.right} ${clip.top}`;
    if (known) known.set(key, clip);
    else clips.set(name, new Map([[key, clip]]));
  };
  walkOperators({ argsArray, fnArray }, ops, (fn, args, { clip }) => {
    if (fn === ops.setFont) setFont(String(args[0]), clip);
    else if (fn === ops.setGState) {
      // An ExtGState can set the font too: `[['Font', [name, size]], …]`.
      for (const [key, value] of args[0] as [string, unknown][])
        if (key === 'Font') setFont(String((value as unknown[])[0]), clip);
    }
  });
  const judged = new Map<string, Box[]>();
  for (const [name, boxes] of clips) if (boxes) judged.set(name, [...boxes.values()]);
  if (judged.size === 0) return;
  return (fontName, area) => judged.get(fontName)?.every((clip) => outside(area, clip)) ?? false;
}
