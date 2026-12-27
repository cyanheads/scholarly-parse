/**
 * @fileoverview What a font's PostScript name says of its face: bold, italic, or a math
 * font. A PDF's runs carry nothing else that tells a heading's weight from the text's.
 * TeX's families spell the face in a letter code (`CMBX10`, `SFTI1000`, `ptmbi8r`), read
 * against the codes their font maps define; every other name is read by its style words,
 * written out (`Arial-BoldItalicMT`) or abbreviated (`HelveticaNeueLTStd-BdIt`).
 * @module src/formats/pdf/font-face
 */

export interface FontFace {
  bold: boolean;
  italic: boolean;
  /** A math font: letters, symbols, or extensible delimiters set in formulas. */
  math: boolean;
}

type TexStyle = 'bold' | 'bold italic' | 'bold math' | 'italic' | 'math';

/**
 * TeX's font families, by the codes that name a face other than regular text. A slanted
 * face counts as italic; an unslanted italic (`CMU10`, `ecui`) does not. The codes come
 * from the families' own maps and LaTeX's font definition files, and each pattern spans the
 * whole name, so a name of another family that only opens alike is not taken.
 */
const TEX_FONTS: [RegExp, TexStyle][] = [
  // Computer Modern, its CM Bright (`br`, `HF…` in the free fonts) and slide (`LCM…`) variants.
  [/^(?:cm|hf|i?lcm)(?:b|bx|brbx|ssb|ssbx|ssdc)\d*$/i, 'bold'],
  [/^cmbx(?:sl|ti)\d*$/i, 'bold italic'],
  [/^(?:cm|hf|i?lcm)(?:brsl|itt|sl|sltl|sltt|ssi|ssqi|ti)\d*$/i, 'italic'],
  [/^(?:cm|hf)(?:br(?:as|bs|mi|sy)|ex|mi|sy)\d*$/i, 'math'],
  [/^(?:cm|hf)(?:brmb|bsy|mib)\d*$/i, 'bold math'],
  // The same faces in TeX's T1 and TS1 encodings: `ecbx1000`, `tcti0900`, CM-Super's `SFBX1000`.
  [/^(?:ec|tc|sf)(?:bbx|bsr|bx|lb|rb|ssdc|sx|xc)\d+$/i, 'bold'],
  [/^(?:ec|tc|sf)(?:bi|bl|bso|lo|oc|so)\d+$/i, 'bold italic'],
  [/^(?:ec|tc|sf)(?:bmo|bto|ci|it|li|osl|oti|qi|sc|si|sl|st|ti|vi)\d+$/i, 'italic'],
  // The AMS fonts: Euler, the symbol fonts, and the Cyrillic of the Washington encoding.
  [/^(?:eu(?:ex|[frs]m)|lasy|ms[ab]m)\d*$/i, 'math'],
  [/^(?:eu[frs]b|lasyb)\d*$/i, 'bold math'],
  [/^wncyb\d+$/i, 'bold'],
  [/^wncyi\d+$/i, 'italic'],
  // Blackboard bold is a letterform, not a weight.
  [/^(?:bbold\d*|\w*BlackboardBold)$/i, 'math'],
  // Times and Palatino for TeX (txfonts, pxfonts, newtx): `rtxb`, `Rpxi`, `txbmia`, `NewTXMI`.
  [/^r?[tp][1c]?xb(?:sc|ss|sssc|tt|ttsc)?$/i, 'bold'],
  [/^r?[tp]c?xbi$/i, 'bold italic'],
  [/^r?[tp]c?xi$/i, 'italic'],
  [/^(?:new|rn?)?[tp]x(?:ex|mi|sy)[a-z]*\d*$/i, 'math'],
  [/^(?:new|rn?)?[tp]xb(?:ex|mi|sy)[a-z]*\d*$/i, 'bold math'],
  // Linux Libertine and Biolinum: `LinLibertineTB`, and `Z` for its semibold.
  [/^Lin(?:Biolinum|Libertine)M?T[BZ]$/, 'bold'],
  [/^Lin(?:Biolinum|Libertine)M?T[BZ][IO]$/, 'bold italic'],
  [/^Lin(?:Biolinum|Libertine)M?T[IO]$/, 'italic'],
  // Berry's fontname scheme: supplier, two for the typeface, weight, variants, encoding, width.
  [/^[a-z]\w\w[bcdhsux][a-hj-np-z]*[789][a-z][a-z]?$/, 'bold'],
  [/^[a-z]\w\w[bcdhsux][a-z]*[789][a-z][a-z]?$/, 'bold italic'],
  [/^[a-z]\w\w[a-z][a-hj-np-z]*[io][a-z]*[789][a-z][a-z]?$/, 'italic'],
];

const MATH_FONT =
  /^(?:STIX(?:Two)?Math|STIX-(?:Italic|Regular)|Cambria.?Math|Symbol|MTSY|MTMI|RMTMI|Euclid|LucidaNewMath|rsfs|TeX_CM_Maths)/i;

/**
 * A weight or slope written out, wherever it stands in the name (`LMRomanDemi10-Regular`,
 * `GothamMedium`). Medium counts as bold: beside a lighter text face it is the weight a
 * paper's labels and headings are set in.
 */
const BOLD = /bold|black(?!adder|board|letter)|heavy/i;
const DEMI_OR_MEDIUM = /(?:Demi|Medium)(?![a-z])|\bdemi\b/;
const ITALIC = /italic|oblique|slant/i;

/**
 * Style abbreviations: Adobe's list for the style part of a font name (Technical Note
 * #5088), the `Smbd`, `Medi`, `Ita`, `Ital`, and `Obli` foundries add to it, a CSS weight,
 * and the bare `B`, `I`, and `BI` typesetting houses close a hashed name with
 * (`AdvOT83f7eb24.B`, `AdvOpti-BI`).
 */
const BOLD_CODE =
  /(?:Bd|Blk|Dm|Hv|Md|Medi|Smbd)(?![a-z])|[-_,. ](?:bd|medi(?:um)?)\b|[-_,.](?:BI?|bi?)$|[-_,. ][6-9]00(?!\d)/;
const ITALIC_CODE =
  /(?:Ic|It|Ita|Ital|Ks|Obli?|Sl)(?![a-z])|(?:Bd|Blk|Cn|Ex|Hv|Lt|Md)O(?![a-z])|[-_,. ]ita?\b|[-_,.](?:B?I|b?i)$/;

/** The abbreviations that may close a name with no style part (`MinionProIt`). */
const BOLD_END = /(?:Bd|Blk|Hv|Smbd)\d*$/;
const ITALIC_END = /(?:It|Ital|Obl)\d*$/;

/**
 * The face a font's PostScript name states. The style part of a name begins at its first
 * separator; an abbreviation counts only there or at the name's end, so letters inside a
 * family name or a hashed one (`AdvTTa84ba16c`) state nothing.
 */
export function fontFace(name: string): FontFace {
  // `ABCDEF+` marks a subset; `+fb` and `+20` name the page of extra glyphs a face is split into.
  const face = name
    .replace(/^[A-Z]{6}\+/, '')
    .replace(/\+[0-9a-f]{2}$/, '')
    .replace(/-Identity-[HV]$/, '');
  const tex = TEX_FONTS.find(([pattern]) => pattern.test(face))?.[1];
  if (tex) {
    return {
      bold: tex.startsWith('bold'),
      italic: tex.endsWith('italic'),
      math: tex.endsWith('math'),
    };
  }
  const separator = face.search(/[-_,. ]/);
  const [bold, italic] =
    separator < 0
      ? [BOLD_END.test(face), ITALIC_END.test(face)]
      : [BOLD_CODE.test(face.slice(separator)), ITALIC_CODE.test(face.slice(separator))];
  return {
    bold: bold || BOLD.test(face) || DEMI_OR_MEDIUM.test(face),
    italic: italic || ITALIC.test(face),
    math: MATH_FONT.test(face),
  };
}
