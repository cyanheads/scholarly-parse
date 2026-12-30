# Changelog

All notable changes to this project. Each entry links to its full per-version file in [changelog/](changelog/).

## [0.4.1](changelog/0.4.x/0.4.1.md) — 2026-12-30

parseLatexml keeps boxed text and captions it dropped, parseJats names every supplement file and marks pictures in text, and parsePdf reads pages whose box does not start at 0.

## [0.4.0](changelog/0.4.x/0.4.0.md) — 2026-12-27

parsePdf gives figures the pictures embedded in the file, loaded by the new pdfImageLoader, and reads abstracts, introductions, references, tables, captions, and nested headings it used to drop or misplace.

## [0.3.0](changelog/0.3.x/0.3.0.md) — 2026-12-26

inlineImages splits rendered Markdown into text and pictures, images with a web address are written as Markdown images, and parseHtml reads every reference section and keeps the sections set beside it.

## [0.2.4](changelog/0.2.x/0.2.4.md) — 2026-11-30

parsePdf starts paragraphs at indents, bullets, and short sentence-ending lines, and keeps letter-spaced back matter and hidden form text out of the body; corpus:agreement scores PDF body text against JATS.

## [0.2.3](changelog/0.2.x/0.2.3.md) — 2026-11-15

PDF parsing reads font names under pdf.js 6 and fixes captions in other languages, tables across columns, title superscripts, and wrapped headings; HTML error pages with inline markup are blocked; TEI heading-only abstracts and JATS collaboration affiliations are read.

## [0.2.2](changelog/0.2.x/0.2.2.md) — 2026-10-17

arXiv IDs read from reference links, `citation-alternatives`, and arXiv DOIs; a rowspan ends with its row group; HTTP error and arXiv no-paper pages no longer parse as documents; PDF layout and reference-list fixes.

## [0.2.1](changelog/0.2.x/0.2.1.md) — 2026-10-08 · 🛡️ Security

Rendered Markdown never yields a live HTML node outside link text, checked against a GFM parser, with emphasis, JATS citation, XML well-formedness, and identifier fixes.

## [0.2.0](changelog/0.2.x/0.2.0.md) — 2026-10-06 · 🛡️ Security

Escaping that holds across element boundaries and HTML nesting bounded before the DOM is built, plus toSections entries for footnotes and references, PDF footnotes, a PDF abort signal, and parsing fixes in every format.

## [0.1.1](changelog/0.1.x/0.1.1.md) — 2026-09-26 · 🛡️ Security

Hardening against hostile input: PDF reading budgets, one table budget per document, capped Markdown nesting, and linear-time text patterns, plus Grobid TEI outline fixes.

## [0.1.0](changelog/0.1.x/0.1.0.md) — 2026-09-26

First release: JATS, Grobid TEI, arXiv LaTeXML, publisher HTML, and PDF parsed into one document model and rendered as Markdown.
