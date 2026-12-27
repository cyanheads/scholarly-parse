/**
 * @fileoverview The names a paper's parts are headed with, and how a heading's text is
 * reduced to compare with them: its printed number and closing punctuation removed.
 * @module src/formats/pdf/section-names
 */

/** Headings a paper commonly uses, matched after any numbering is removed. */
export const KNOWN_HEADING =
  /^(?:abstract|summary|introduction|background(?: (?:&|and) summary)?|case (?:presentation|description)|data records|technical validation|usage notes|related work|preliminaries|methods?|materials and methods|methodology|experiments?|experimental (?:setup|section|results)|results(?: and discussion)?|discussion(?: and conclusions?)?|conclusions?|conclusions? and future work|limitations|acknowledge?ments?|references|bibliography|literature cited|appendix(?: [a-z])?|appendices|supplementary (?:material|information)|data availability(?: statement)?|code availability|funding|author contributions|competing interests|conflicts? of interest|declarations|ethics(?: statement)?|abbreviations)$/i;

/** What papers head the main sections they most often divide. */
export const DIVIDED_HEADING = {
  discussion: /^discussion(?: and conclusions?)?$/i,
  methods:
    /^(?:(?:materials?|patients|participants|subjects) and methods?|methods?(?: and materials?)?|methodology|experimental (?:procedures?|section))$/i,
  results: /^(?:results|findings)(?: and discussion)?$/i,
};

/**
 * What a reference list is headed, in English and in the languages journals print:
 * French, Spanish, Portuguese, Italian, German, Dutch, and Indonesian. `Literature` alone
 * also heads a review of it, so it is left out.
 */
export const REFERENCES_HEADING =
  /^(?:(?:notes and )?references?(?: (?:cited|list|and notes))?|bibliography|(?:literature|works) cited|r[eé]f[eé]rences(?: bibliographiques)?|bibliographie|refer[eê]ncias(?: bibliogr[aá]ficas)?|bibliograf[ií]a|riferimenti(?: bibliografici)?|literatur(?:verzeichnis)?|literatuur(?:lijst)?|referenties|daftar (?:pustaka|rujukan))$/i;

export const ABSTRACT_HEADING = /^(?:abstract|summary)$/i;
export const ABSTRACT_RUN_IN = /^(?:abstract|summary)\b\s*[.:—–-]?\s*(?=\S)/i;
export const KEYWORDS_LINE = /^(?:key\s?words?|index terms)\b\s*[.:—–-]?\s*/i;

/** Headings of a structured abstract's parts, set as small headings or bold run-in labels. */
export const ABSTRACT_PART =
  /^(?:background|context|importance|introduction|aims?|objectives?|purpose|hypothes[ie]s|design|setting|participants|patients|interventions?|methods?|methodology|materials and methods|measurements|main outcome measures?|results?|findings|conclusions?|interpretation|implications|significance|case (?:presentation|report|description)|trial registration|registration|funding|evidence before this study|added value of this study|implications of all the available evidence)$/i;

/** A heading's text without its printed number: `1`, `2.1`, `IV.`, `B.` (the last two as IEEE sets them). */
export function stripNumber(text: string): string {
  return text
    .replace(/^(?:\d{1,2}\.)*\d{1,2}\.?\s+/, '')
    .replace(/^(?:[IVX]{1,4}|[A-H])\.\s+/, '')
    .trim();
}

/** A heading's text without its number or closing colon, as its name is matched. */
export function bareTitle(text: string): string {
  return stripNumber(text).replace(/[.:]$/, '');
}
