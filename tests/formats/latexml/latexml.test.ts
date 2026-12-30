/**
 * @fileoverview `parseLatexml` on synthetic LaTeXML pages: the section outline rebuilt
 * when an unclosed inline element swallows the sections after it, floats LaTeXML writes
 * as spans, subfigure and subtable panels, a bare tabular used as a spacer, an abstract
 * set as a section, entity-written text, `\url` links, MathML with no TeX, text split
 * across spans, drawings (frames of prose and diagrams), captions set apart from their
 * tables, and front matter at document size.
 * @module tests/formats/latexml/latexml.test
 */
import { describe, expect, it } from 'vitest';
import { parseLatexml } from '../../../src/formats/latexml/index.js';
import type { Block, ScholarlyDocument, Section } from '../../../src/model/document.js';
import { toMarkdown } from '../../../src/render/index.js';
import { expectLinear } from '../../linear.js';

const ABSTRACT = `<div class="ltx_abstract"><h6 class="ltx_title ltx_title_abstract">Abstract</h6>
    <p class="ltx_p">The abstract.</p></div>`;

function page(content: string, abstract = ABSTRACT): string {
  return `<!DOCTYPE html><html lang="en"><head><meta name="generator" content="LaTeXML"></head>
    <body><div class="ltx_page_main"><div class="ltx_page_content"><article class="ltx_document">
    <h1 class="ltx_title ltx_title_document">A paper</h1>
    ${abstract}${content}</article></div></div></body></html>`;
}

const heading = (level: number, tag: string, text: string) =>
  `<h${level} class="ltx_title"><span class="ltx_tag">${tag} </span>${text}</h${level}>`;

async function parse(html: string): Promise<ScholarlyDocument> {
  const result = await parseLatexml(html);
  if (!result.ok) throw new Error(`${result.error.reason}: ${result.error.message}`);
  return result.document;
}

function blocks(sections: Section[]): Block[] {
  return sections.flatMap((section) => [...section.blocks, ...blocks(section.sections)]);
}

describe('pages that are not a conversion', () => {
  it('fails arXiv’s page for a paper with no HTML as empty', async () => {
    const result = await parseLatexml(
      `<!DOCTYPE html><html lang="en"><head><title> | arXiv e-print repository</title></head>
      <body><header><a href="/">arXiv</a></header><main><h1>No HTML for '2508.18163v1'</h1>
      <p>HTML is not available for the source.</p></main></body></html>`,
    );
    expect(result).toEqual({
      error: {
        message: 'The page reports that no HTML conversion of the paper is available',
        reason: 'empty',
      },
      ok: false,
    });
  });

  it.each([
    ['in a paragraph', '<p>No HTML for this paper.</p>'],
    ['in a subheading', "<h2>No HTML for '2508.18163v1'</h2>"],
    ['in a heading with markup', "<h1><span>No HTML for</span> '2508.18163v1'</h1>"],
    [
      'on a long page',
      `<h1>Conversion to HTML had a Fatal error</h1><p>${'log line '.repeat(500)}</p>`,
    ],
  ])('fails a page reporting a failed conversion %s as empty', async (_where, body) => {
    const result = await parseLatexml(
      `<html><head><title>arXiv</title></head><body>${body}</body></html>`,
    );
    expect(result).toEqual({
      error: {
        message: 'The page reports that no HTML conversion of the paper is available',
        reason: 'empty',
      },
      ok: false,
    });
  });

  it('fails any other page without LaTeXML markup as wrong-format', async () => {
    const result = await parseLatexml(
      '<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>',
    );
    expect(result).toMatchObject({ error: { reason: 'wrong-format' }, ok: false });
  });
});

describe('abstract', () => {
  it('reads a leading unnumbered section titled Abstract as the abstract', async () => {
    // `\subsection*{Abstract}` in place of the abstract environment.
    const document = await parse(
      page(
        `<section id="S0.SSx1" class="ltx_subsection"><h3 class="ltx_title">Abstract</h3>
        <div class="ltx_para"><p class="ltx_p">What we did.</p></div></section>
        <section id="S1" class="ltx_section">${heading(2, '1', 'Introduction')}
        <div class="ltx_para"><p class="ltx_p">Why.</p></div></section>`,
        '',
      ),
    );
    expect(document.abstracts).toEqual([
      {
        kind: 'main',
        sections: [
          {
            blocks: [{ text: 'What we did.', type: 'paragraph' }],
            id: 'S0.SSx1',
            kind: 'body',
            sections: [],
          },
        ],
      },
    ]);
    expect(document.body.map((section) => section.title)).toEqual(['Introduction']);
    expect(document.diagnostics.warnings.map((w) => w.code)).not.toContain('no-abstract');
  });

  it('reads a front-matter paragraph with a bold Abstract run-in heading as the abstract', async () => {
    const document = await parse(
      page(
        `<div class="ltx_para"><p class="ltx_p"><span class="ltx_text ltx_font_bold">A title set by hand</span></p></div>
        <div class="ltx_para"><p class="ltx_p"><span class="ltx_text ltx_font_bold">Abstract.</span> What we did.</p></div>
        <section id="S1" class="ltx_section">${heading(2, '1', 'Introduction')}
        <div class="ltx_para"><p class="ltx_p">Why.</p></div></section>`,
        '',
      ),
    );
    expect(document.abstracts).toEqual([
      {
        kind: 'main',
        sections: [
          {
            blocks: [{ text: 'What we did.', type: 'paragraph' }],
            id: 'abstract-1-1',
            kind: 'body',
            sections: [],
          },
        ],
      },
    ]);
    expect(document.body.map((section) => [section.title, section.blocks])).toEqual([
      [undefined, [{ text: '**A title set by hand**', type: 'paragraph' }]],
      ['Introduction', [{ text: 'Why.', type: 'paragraph' }]],
    ]);
  });
});

describe('sections and floats', () => {
  it('rebuilds the outline an unclosed inline element swallowed, reading span floats', async () => {
    // LaTeXML left a <span> open around a macro it could not expand: every section after
    // it parses inside §1's paragraph, and the float there is written as spans.
    const document = await parse(
      page(`<section id="S1" class="ltx_section">${heading(2, '1', 'Approach')}
        <div class="ltx_para"><p class="ltx_p">Text <span class="ltx_text">left open
        <section id="S2" class="ltx_section">${heading(2, '2', 'Evaluation')}
        <div class="ltx_para"><span class="ltx_p">Results.</span></div>
        <span id="S2.T1" class="ltx_table"><span class="ltx_caption"><span class="ltx_tag ltx_tag_table">Table 1. </span>Operators</span>
        <span class="ltx_tabular"><span class="ltx_tr"><span class="ltx_td">A</span><span class="ltx_td">B</span></span></span></span>
        <section id="S2.SS1" class="ltx_subsection">${heading(3, '2.1', 'Metrics')}
        <div class="ltx_para"><p class="ltx_p">Detail.</p></div></section>
        </section></span></p></div></section>`),
    );
    expect(
      document.body.map((s) => [s.label, s.title, s.sections.map((sub) => sub.title)]),
    ).toEqual([
      ['1', 'Approach', []],
      ['2', 'Evaluation', ['Metrics']],
    ]);
    expect(blocks(document.body).filter((b) => b.type === 'table')).toEqual([
      {
        caption: 'Operators',
        headerRows: 0,
        id: 'S2.T1',
        label: 'Table 1',
        rows: [['A', 'B']],
        type: 'table',
      },
    ]);
  });

  it('labels each subtable with its panel caption, the float caption heading them', async () => {
    const panel = (id: string, tag: string, cell: string) =>
      `<figure id="${id}" class="ltx_table ltx_figure_panel"><table class="ltx_tabular"><tbody>
        <tr class="ltx_tr"><td class="ltx_td">${cell}</td></tr></tbody></table>
        <figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_table">${tag} </span>Panel ${cell}</figcaption></figure>`;
    const float = (caption: string) =>
      `<figure id="T1" class="ltx_table"><div class="ltx_flex_figure">
        ${panel('T1.sf1', '(a)', 'A')}${panel('T1.sf2', '(b)', 'B')}</div>${caption}</figure>`;

    const uncaptioned = await parse(page(`<div class="ltx_para">${float('')}</div>`));
    expect(
      blocks(uncaptioned.body).map((b) => b.type === 'table' && [b.id, b.label, b.caption]),
    ).toEqual([
      ['T1.sf1', '(a)', 'Panel A'],
      ['T1.sf2', '(b)', 'Panel B'],
    ]);
    // No float caption heads the panels: the first follows the abstract directly.
    const markdown = toMarkdown(uncaptioned);
    expect(markdown).toContain('The abstract.\n\n**(a).** Panel A');
    expect(markdown).toContain('**(b).** Panel B');

    const captioned = await parse(
      page(
        `<div class="ltx_para">${float(
          '<figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_table">Table 1: </span>Both</figcaption>',
        )}</div>`,
      ),
    );
    expect(blocks(captioned.body).map((b) => b.type)).toEqual(['paragraph', 'table', 'table']);
    expect(toMarkdown(captioned)).toContain('**Table 1.** Both\n\n**(a).** Panel A');
  });

  it('leaves out a bare tabular holding only a rule', async () => {
    const document = await parse(
      page(`<div class="ltx_para"><table class="ltx_tabular"><tbody><tr class="ltx_tr">
        <td class="ltx_td"><span class="ltx_rule" style="width:0pt;height:24pt;"></span></td>
        </tr></tbody></table></div>
        <section id="S1" class="ltx_section">${heading(2, '1', 'Introduction')}
        <div class="ltx_para"><p class="ltx_p">Text.</p></div></section>`),
    );
    expect(blocks(document.body).map((b) => b.type)).toEqual(['paragraph']);
  });

  it('keeps a table set as a panel beside a figure image, after the figure', async () => {
    const document = await parse(
      page(`<figure id="F2" class="ltx_figure"><img src="x1.png" class="ltx_graphics ltx_figure_panel">
        <table class="ltx_tabular ltx_figure_panel"><tbody><tr class="ltx_tr"><td class="ltx_td">What?</td>
        <td class="ltx_td">Quoi? (fra)</td></tr></tbody></table>
        <figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_figure">Figure 2: </span>Question types.</figcaption></figure>`),
    );
    expect(blocks(document.body)).toMatchObject([
      { caption: 'Question types.', label: 'Figure 2', type: 'figure' },
      { headerRows: 0, rows: [['What?', 'Quoi? (fra)']], type: 'table' },
    ]);
  });

  it('keeps the text of a figure that holds nothing else, after its caption', async () => {
    // 2604.21816v1 sets its Algorithm 1 in a figure as a bold line over a verbatim.
    const document = await parse(
      page(
        `<figure id="F1" class="ltx_figure"><p class="ltx_p">Algorithm 1.</p><pre class="ltx_verbatim">a <- 1
b <- 2</pre><figcaption><span class="ltx_tag">Figure 1: </span>A pass.</figcaption></figure>`,
      ),
    );
    expect(blocks(document.body)).toEqual([
      { caption: 'A pass.', id: 'F1', label: 'Figure 1', type: 'figure' },
      { text: 'Algorithm 1.', type: 'paragraph' },
      { text: 'a <- 1\nb <- 2', type: 'code' },
    ]);
  });

  it('keeps the image of every subfigure panel, captioned or not', async () => {
    const panel = (id: string, image: string, caption = '') =>
      `<figure id="${id}" class="ltx_figure ltx_figure_panel"><object type="image/svg+xml"
        data="${image}" class="ltx_graphics"></object>${caption}</figure>`;
    const document = await parse(
      page(`<figure id="F3" class="ltx_figure"><div class="ltx_flex_figure">
        ${panel('F3.sf1', 'a.svg')}${panel('F3.sf2', 'b.svg')}
        ${panel('F3.sf3', 'c.svg', '<figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_figure">(c) </span>Late.</figcaption>')}
        </div><figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_figure">Figure 3: </span>Runs.</figcaption></figure>`),
    );
    expect(blocks(document.body)).toEqual([
      { caption: 'Runs.', href: 'a.svg', id: 'F3', label: 'Figure 3', type: 'figure' },
      { href: 'b.svg', id: 'F3.sf2', type: 'figure' },
      { caption: 'Late.', href: 'c.svg', id: 'F3.sf3', label: '(c)', type: 'figure' },
    ]);
  });

  describe('a figure’s pictures', () => {
    const image = (src: string) => `<img src="${src}" class="ltx_graphics">`;
    const caption = (tag: string, text: string) =>
      `<figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_figure">${tag}: </span>${text}</figcaption>`;
    /** A figure as LaTeXML writes one: its content in a flex box, its caption straight in the `<figure>`. */
    const figure = (id: string, content: string, captioned = '') =>
      `<figure id="${id}" class="ltx_figure"><div class="ltx_flex_figure">${content}</div>${captioned}</figure>`;

    it('gives an image in a captioned panel to that panel only', async () => {
      const document = await parse(
        page(
          figure(
            'F1',
            `${figure('F1.sf1', image('a.png'), caption('(a)', 'One.'))}
            ${figure('F1.sf2', image('b.png'), caption('(b)', 'Two.'))}`,
            caption('Figure 1', 'Both.'),
          ),
        ),
      );
      expect(blocks(document.body)).toEqual([
        { caption: 'Both.', id: 'F1', label: 'Figure 1', type: 'figure' },
        { caption: 'One.', href: 'a.png', id: 'F1.sf1', label: '(a)', type: 'figure' },
        { caption: 'Two.', href: 'b.png', id: 'F1.sf2', label: '(b)', type: 'figure' },
      ]);
    });

    it('keeps the image beside captioned panels as the figure’s own', async () => {
      const document = await parse(
        page(
          figure(
            'F1',
            `${figure('F1.sf1', image('a.png'), caption('(a)', 'One.'))}${image('legend.png')}`,
            caption('Figure 1', 'Both.'),
          ),
        ),
      );
      expect(blocks(document.body)).toEqual([
        { caption: 'Both.', href: 'legend.png', id: 'F1', label: 'Figure 1', type: 'figure' },
        { caption: 'One.', href: 'a.png', id: 'F1.sf1', label: '(a)', type: 'figure' },
      ]);
    });

    it('reads panels inside a panel by the innermost caption around each', async () => {
      const document = await parse(
        page(
          figure(
            'F1',
            `${figure(
              'F1.fig1',
              `${figure('F1.sf1', image('a.png'), caption('(a)', 'One.'))}
              ${figure('F1.sf2', image('b.png'), caption('(b)', 'Two.'))}`,
            )}
            ${figure(
              'F1.fig2',
              `${figure('F1.fig3', image('c.png'))}${figure('F1.fig4', image('d.png'))}
              ${figure('F1.sf3', image('e.png'), caption('(i)', 'Late.'))}`,
              caption('(c)', 'Views.'),
            )}`,
            caption('Figure 1', 'All.'),
          ),
        ),
      );
      expect(blocks(document.body)).toEqual([
        { caption: 'All.', id: 'F1', label: 'Figure 1', type: 'figure' },
        { caption: 'One.', href: 'a.png', id: 'F1.sf1', label: '(a)', type: 'figure' },
        { caption: 'Two.', href: 'b.png', id: 'F1.sf2', label: '(b)', type: 'figure' },
        { caption: 'Views.', href: 'c.png', id: 'F1.fig2', label: '(c)', type: 'figure' },
        { href: 'd.png', id: 'F1.fig4', type: 'figure' },
        { caption: 'Late.', href: 'e.png', id: 'F1.sf3', label: '(i)', type: 'figure' },
      ]);
    });

    it('leaves out a figure that only sets captioned panels side by side', async () => {
      const document = await parse(
        page(
          figure(
            'F1',
            `${figure('F1.fig1', image('a.png'), caption('Figure 1', 'One.'))}
            ${figure('F1.fig2', image('b.png'), caption('Figure 2', 'Two.'))}`,
          ),
        ),
      );
      expect(blocks(document.body)).toEqual([
        { caption: 'One.', href: 'a.png', id: 'F1.fig1', label: 'Figure 1', type: 'figure' },
        { caption: 'Two.', href: 'b.png', id: 'F1.fig2', label: 'Figure 2', type: 'figure' },
      ]);
    });

    it('keeps every image set side by side in one figure or panel, in order', async () => {
      const document = await parse(
        page(
          figure(
            'F1',
            `${image('a.png')}${image('b.png')}
            ${figure('F1.sf1', image('c.png') + image('d.png'), caption('(c)', 'Pair.'))}
            ${figure('F1.fig1', image('e.png') + image('f.png'))}`,
            caption('Figure 1', 'All.'),
          ),
        ),
      );
      expect(blocks(document.body)).toEqual([
        {
          caption: 'All.',
          href: 'a.png',
          hrefs: ['a.png', 'b.png'],
          id: 'F1',
          label: 'Figure 1',
          type: 'figure',
        },
        {
          caption: 'Pair.',
          href: 'c.png',
          hrefs: ['c.png', 'd.png'],
          id: 'F1.sf1',
          label: '(c)',
          type: 'figure',
        },
        { href: 'e.png', hrefs: ['e.png', 'f.png'], id: 'F1.fig1', type: 'figure' },
      ]);
    });

    it('keeps every table in a captioned panel, beside a picture or alone', async () => {
      const tabular = (cell: string) =>
        `<table class="ltx_tabular"><tbody><tr class="ltx_tr"><td class="ltx_td">${cell}</td></tr></tbody></table>`;
      const document = await parse(
        page(
          figure(
            'F1',
            `${figure('F1.sf1', image('a.png') + tabular('A'), caption('(a)', 'One.'))}
            ${figure('F1.sf2', tabular('B') + tabular('C'), caption('(b)', 'Two.'))}`,
            caption('Figure 1', 'Both.'),
          ),
        ),
      );
      expect(blocks(document.body)).toEqual([
        { caption: 'Both.', id: 'F1', label: 'Figure 1', type: 'figure' },
        { caption: 'One.', href: 'a.png', id: 'F1.sf1', label: '(a)', type: 'figure' },
        { headerRows: 0, rows: [['A']], type: 'table' },
        {
          caption: 'Two.',
          headerRows: 0,
          id: 'F1.sf2',
          label: '(b)',
          rows: [['B']],
          type: 'table',
        },
        { headerRows: 0, rows: [['C']], type: 'table' },
      ]);
    });

    it('takes no description from the `alt` LaTeXML writes where the source has none', async () => {
      const described = (alt: string) =>
        page(`<figure id="F1" class="ltx_figure"><img src="a.png" alt="${alt}"></figure>`);
      const figures = await Promise.all(
        ['Refer to caption', '[Uncaptioned image]', 'A rising line'].map(async (alt) =>
          blocks((await parse(described(alt))).body),
        ),
      );
      expect(figures).toEqual([
        [{ href: 'a.png', id: 'F1', type: 'figure' }],
        [{ href: 'a.png', id: 'F1', type: 'figure' }],
        [{ alt: 'A rising line', href: 'a.png', id: 'F1', type: 'figure' }],
      ]);
    });

    it('reads a figure of many panels and images in time linear in them', async () => {
      const panels = (n: number) =>
        page(
          figure(
            'F1',
            `${figure('', image('a.png'), caption('(a)', 'One.'))}${figure('', image('b.png'))}${image('c.png')}`.repeat(
              n,
            ),
            caption('Figure 1', 'All.'),
          ),
        );
      await expectLinear(panels, parse, { from: 100, to: 1_600 });
    });
  });

  describe('pictures outside a figure', () => {
    const image = (src: string, alt = '[Uncaptioned image]') =>
      `<img src="${src}" class="ltx_graphics" alt="${alt}">`;
    const para = (content: string) => `<div class="ltx_para">${content}</div>`;
    const text = (content: string) => para(`<p class="ltx_p">${content}</p>`);
    const caption = (tag: string, words: string) =>
      `<span class="ltx_tag ltx_tag_figure">${tag}: </span>${words}`;
    const figure = (id: string, content: string) =>
      `<figure id="${id}" class="ltx_figure">${content}</figure>`;
    const captioned = (id: string, tag: string, words: string, content = '') =>
      figure(id, `${content}<figcaption class="ltx_caption">${caption(tag, words)}</figcaption>`);
    const bodyOf = async (content: string) => blocks((await parse(page(content))).body);

    it('reads a picture alone in its paragraph as a figure, and several as one', async () => {
      expect(
        await bodyOf(
          para(image('a.png')) +
            text(`<span class="ltx_text">${image('b.png', 'A map')}</span> ${image('c.png')}`) +
            text('Text.'),
        ),
      ).toEqual([
        { href: 'a.png', type: 'figure' },
        { alt: 'A map', href: 'b.png', hrefs: ['b.png', 'c.png'], type: 'figure' },
        { text: 'Text.', type: 'paragraph' },
      ]);
    });

    it('leaves out an icon in a sentence, before its text or after', async () => {
      expect(
        await bodyOf(
          text(`${image('github.png')} Code is public.`) + text(`We use Llama ${image('l.png')}.`),
        ),
      ).toEqual([
        { text: 'Code is public.', type: 'paragraph' },
        { text: 'We use Llama .', type: 'paragraph' },
      ]);
    });

    it('gives a picture to the caption set apart straight after it', async () => {
      // 2603.12605v1: a teaser in a minipage, captioned with \captionof.
      expect(
        await bodyOf(
          `<div class="ltx_logical-block">${para(image('a.png') + image('b.png'))}
          ${captioned('F1', 'Figure 1', 'Overview.')}</div>`,
        ),
      ).toEqual([
        {
          caption: 'Overview.',
          href: 'a.png',
          hrefs: ['a.png', 'b.png'],
          id: 'F1',
          label: 'Figure 1',
          type: 'figure',
        },
      ]);
      // The same two straight in a section (2612.40073v1), and at the top of the article.
      const apart = para(image('a.png')) + captioned('F1', 'Figure 1', 'Overview.');
      const joined = {
        caption: 'Overview.',
        href: 'a.png',
        id: 'F1',
        label: 'Figure 1',
        type: 'figure',
      };
      expect(await bodyOf(apart)).toEqual([joined]);
      expect(
        await bodyOf(`<section class="ltx_section">${heading(2, '1', 'One')}${apart}</section>`),
      ).toEqual([joined]);
    });

    it('keeps a picture apart from a figure with its own, and one past other text', async () => {
      const loose = { href: 'a.png', type: 'figure' };
      const own = await bodyOf(
        para(image('a.png')) + captioned('F1', 'Figure 1', 'Own.', image('b.png')),
      );
      expect(own).toEqual([
        loose,
        { caption: 'Own.', href: 'b.png', id: 'F1', label: 'Figure 1', type: 'figure' },
      ]);
      const past = await bodyOf(
        para(image('a.png')) + text('Text.') + captioned('F1', 'Figure 1', 'Bare.'),
      );
      expect(past).toEqual([
        loose,
        { text: 'Text.', type: 'paragraph' },
        { caption: 'Bare.', id: 'F1', label: 'Figure 1', type: 'figure' },
      ]);
      // A picture that has a float of its own is not one looking for a caption.
      const floated = await bodyOf(
        figure('F0', image('a.png')) + captioned('F1', 'Figure 1', 'Bare.'),
      );
      expect(floated).toEqual([
        { ...loose, id: 'F0' },
        { caption: 'Bare.', id: 'F1', label: 'Figure 1', type: 'figure' },
      ]);
    });

    it('reads a picture and its caption in a minipage, and in an IEEE after-title note', async () => {
      const spanCaption = `<span class="ltx_caption">${caption('Fig. 1', 'Overview.')}</span>`;
      const minipage = `<span id="g" class="ltx_block ltx_minipage">${image('a.png')}${spanCaption}</span>`;
      // 2612.39037v1 and 2612.39159v1: \IEEEaftertitletext, its picture in a minipage or bare.
      const afterTitle = (content: string) =>
        '<span class="ltx_note ltx_role_aftertitle"><sup class="ltx_note_mark">†</sup><span class="ltx_note_outer">' +
        '<span class="ltx_note_content"><sup class="ltx_note_mark">†</sup><span class="ltx_note_type">aftertitle: </span>' +
        `${content}</span></span></span>`;
      const shown = { caption: 'Overview.', href: 'a.png', label: 'Fig. 1', type: 'figure' };
      expect(await bodyOf(text(minipage))).toEqual([{ ...shown, id: 'g' }]);
      expect(await bodyOf(afterTitle(minipage))).toEqual([{ ...shown, id: 'g' }]);
      expect(await bodyOf(afterTitle(image('a.png') + spanCaption))).toEqual([shown]);
      expect(await bodyOf(afterTitle('Preprint.') + text('Text.'))).toEqual([
        { text: 'Text.', type: 'paragraph' },
      ]);
    });

    it('keeps the text of a box that holds a captioned picture and more', async () => {
      const spanCaption = `<span class="ltx_caption">${caption('Fig. 1', 'Overview.')}</span>`;
      expect(
        await bodyOf(
          `<div class="ltx_block ltx_minipage">${text('Before.')}${image('a.png')}${spanCaption}${text('After.')}</div>`,
        ),
      ).toEqual([
        { text: 'Before.', type: 'paragraph' },
        { text: 'Fig. 1: Overview.', type: 'paragraph' },
        { text: 'After.', type: 'paragraph' },
      ]);
    });

    describe('in a table', () => {
      const row = (...cells: string[]) =>
        `<tr class="ltx_tr">${cells.map((cell) => `<td class="ltx_td">${cell}</td>`).join('')}</tr>`;
      const tabular = (...rows: string[]) =>
        `<table class="ltx_tabular"><tbody>${rows.join('')}</tbody></table>`;
      const nested = (cell: string) =>
        `<span class="ltx_tabular"><span class="ltx_tr"><span class="ltx_td">${cell}</span></span></span>`;
      const read = async (content: string, baseUrl?: string) => {
        const result = await parseLatexml(page(content), baseUrl ? { baseUrl } : {});
        if (!result.ok) throw new Error(result.error.message);
        return result.document;
      };
      const base = 'https://arxiv.org/html/2603.13070v1';
      const grid = `<figure id="T1" class="ltx_table">${tabular(
        row('Input', 'R1', 'R2'),
        row(nested(image('x/G1.png')), image('x/R1.png'), image('x/R2.png', 'Blurred [half]')),
        row('LPIPS', `${image('x/icon.png')} 0.349`, '0.503'),
      )}</figure>`;

      it('shows the pictures of a cell that holds nothing else', async () => {
        // 2603.13070v1, Table I: a row of reconstructions over a row of scores.
        const document = await read(grid, base);
        expect(blocks(document.body)).toEqual([
          {
            headerRows: 0,
            id: 'T1',
            rows: [
              ['Input', 'R1', 'R2'],
              [
                '![image](https://arxiv.org/html/x/G1.png)',
                '![image](https://arxiv.org/html/x/R1.png)',
                '![Blurred [half]](https://arxiv.org/html/x/R2.png)',
              ],
              ['LPIPS', '0.349', '0.503'],
            ],
            type: 'table',
          },
        ]);
        expect(toMarkdown(document)).toContain(
          '| ![image](https://arxiv.org/html/x/G1.png) | ![image](https://arxiv.org/html/x/R1.png) |',
        );
      });

      it('leaves the cell empty when no web address is known for its picture', async () => {
        const [table] = blocks((await read(grid)).body);
        expect(table?.type === 'table' && table.rows[1]).toEqual(['', '', '']);
      });

      it('shows a picture once when the figure around the tabular shows it', async () => {
        const document = await read(
          `<figure id="F1" class="ltx_figure">${tabular(row(image('x/a.png'), 'Ours'))}</figure>`,
          base,
        );
        expect(blocks(document.body)).toEqual([
          { href: 'https://arxiv.org/html/x/a.png', id: 'F1', type: 'figure' },
          { headerRows: 0, rows: [['', 'Ours']], type: 'table' },
        ]);
      });
    });

    it('reads pictures in time linear in them, loose or in cells', async () => {
      const loose = (n: number) =>
        page(
          (para(image('a.png')) + captioned('F', 'Figure 1', 'One.') + text(image('b.png'))).repeat(
            n,
          ) + text(`${image('c.png')} `.repeat(n)),
        );
      await expectLinear(loose, parse, { from: 100, to: 1_600 });
      const cells = (n: number) =>
        page(
          `<table class="ltx_tabular"><tbody>${`<tr class="ltx_tr"><td class="ltx_td">${image('a.png')}</td></tr>`.repeat(n)}</tbody></table>`,
        );
      await expectLinear(cells, parse, { from: 100, to: 6_400 });
    });
  });

  describe('drawings', () => {
    const piece = (content: string) =>
      `<g><foreignObject><span class="ltx_foreignobject_content">${content}</span></foreignObject></g>`;
    const minipage = (content: string) =>
      `<span class="ltx_inline-block ltx_minipage">${content}</span>`;
    const spanPara = (content: string) => `<span class="ltx_p">${content}</span>`;
    const drawing = (id: string, content: string) =>
      `<span class="ltx_inline-block"><svg id="${id}" class="ltx_picture"><g><path d="M 0 0"></path>${content}</g></svg></span>`;
    const diagram = (id: string) =>
      drawing(
        id,
        `${['Encoder', 'Decoder', 'Loss', 'Data'].map(piece).join('')}${piece('<img src="thumb.png">')}`,
      );
    const leftOut = (where: string) => ({
      code: 'unhandled-element',
      message: 'A drawing (SVG) is left out, with the text set in it',
      where,
    });
    const warningsOf = (document: ScholarlyDocument) =>
      document.diagnostics.warnings.filter(({ code }) => code === 'unhandled-element');

    it('reads the prose a frame is drawn around, where the frame stands (#103)', async () => {
      // 2507.04023v3 frames its findings so, 2612.44828v1 its prompts.
      const framed = drawing(
        'S5.p2.pic1',
        piece(minipage(spanPara('<span class="ltx_font_bold">Finding 1</span>'))) +
          piece(
            minipage(
              `${spanPara('Models degrade.')}${spanPara('They must:')}
              <span class="ltx_enumerate"><span class="ltx_item"><span class="ltx_tag ltx_tag_item">1. </span>
              <span class="ltx_para">${spanPara('Read.')}</span></span></span>
              <span class="ltx_description"><span class="ltx_item"><span class="ltx_tag ltx_tag_item"><span class="ltx_font_bold">C01</span></span></span>
              <span class="ltx_item"><span class="ltx_para">${spanPara('Why?')}</span></span></span>`,
            ),
          ),
      );
      const document = await parse(
        page(
          `<div class="ltx_para"><p class="ltx_p">Before.</p></div><div class="ltx_para">${framed}</div>
          <div class="ltx_para"><p class="ltx_p">After.</p></div>`,
        ),
      );
      expect(blocks(document.body)).toEqual([
        { text: 'Before.', type: 'paragraph' },
        {
          blocks: [
            { text: '**Finding 1**', type: 'paragraph' },
            { text: 'Models degrade.', type: 'paragraph' },
            { text: 'They must:', type: 'paragraph' },
            { items: [[{ text: 'Read.', type: 'paragraph' }]], ordered: true, type: 'list' },
            {
              items: [[{ text: '**C01** — Why?', type: 'paragraph' }]],
              ordered: false,
              type: 'list',
            },
          ],
          id: 'S5.p2.pic1',
          sections: [],
          type: 'box',
        },
        { text: 'After.', type: 'paragraph' },
      ]);
      expect(document.diagnostics.warnings).toEqual([]);
    });

    it('follows a figure’s caption with the frames in it, a picture inside one included', async () => {
      const framed = drawing('F7.pic1', piece(minipage(spanPara('You are a judge.'))));
      const pictured = drawing(
        'F8.pic1',
        piece(minipage(`${spanPara('See:')}<figure class="ltx_figure"><img src="a.png"></figure>`)),
      );
      const figure = (id: string, label: string, content: string) =>
        `<figure id="${id}" class="ltx_figure">${content}<figcaption><span class="ltx_tag">${label}: </span>A prompt.</figcaption></figure>`;
      const document = await parse(
        page(figure('F7', 'Figure 7', framed) + figure('F8', 'Figure 8', pictured)),
      );
      expect(blocks(document.body)).toEqual([
        { caption: 'A prompt.', id: 'F7', label: 'Figure 7', type: 'figure' },
        {
          blocks: [{ text: 'You are a judge.', type: 'paragraph' }],
          id: 'F7.pic1',
          sections: [],
          type: 'box',
        },
        { caption: 'A prompt.', id: 'F8', label: 'Figure 8', type: 'figure' },
        {
          blocks: [
            { text: 'See:', type: 'paragraph' },
            { href: 'a.png', type: 'figure' },
          ],
          id: 'F8.pic1',
          sections: [],
          type: 'box',
        },
      ]);
    });

    it('reads a table or a figure set in a float’s frame once', async () => {
      const tabular =
        '<table class="ltx_tabular"><tbody><tr><td class="ltx_td">a</td></tr></tbody></table>';
      const caption = (label: string) =>
        `<figcaption><span class="ltx_tag">${label}: </span>Cap.</figcaption>`;
      const float = (kind: string, label: string, content: string) =>
        `<figure class="ltx_${kind}">${content}${caption(label)}</figure>`;
      const bodyOf = async (content: string) => blocks((await parse(page(content))).body);
      const framed = (content: string) => drawing('pic1', piece(minipage(content)));
      const box = (...inside: Block[]) => ({
        blocks: inside,
        id: 'pic1',
        sections: [],
        type: 'box',
      });
      const says: Block = { text: 'Say:', type: 'paragraph' };
      const rows = { headerRows: 0, rows: [['a']], type: 'table' as const };

      expect(await bodyOf(float('figure', 'Figure 1', framed(spanPara('Say:') + tabular)))).toEqual(
        [{ caption: 'Cap.', label: 'Figure 1', type: 'figure' }, box(says, rows)],
      );
      const inner = float('figure', '(a)', '<img src="a.png">');
      expect(await bodyOf(float('figure', 'Figure 2', framed(spanPara('Say:') + inner)))).toEqual([
        { caption: 'Cap.', label: 'Figure 2', type: 'figure' },
        box(says, { caption: 'Cap.', href: 'a.png', label: '(a)', type: 'figure' }),
      ]);
      // The frame of a table float is drawn around its table, which the caption names.
      const named = { ...rows, caption: 'Cap.', label: 'Table 1' };
      expect(await bodyOf(float('table', 'Table 1', framed(tabular)))).toEqual([named]);
      expect(await bodyOf(float('table', 'Table 1', framed(spanPara('Say:') + tabular)))).toEqual([
        named,
        box(says),
      ]);
      // A diagram's nodes can be tabulars, to break their lines.
      expect(
        await bodyOf(float('figure', 'Figure 3', drawing('pic1', piece(tabular).repeat(5)))),
      ).toEqual([{ caption: 'Cap.', label: 'Figure 3', type: 'figure' }]);
    });

    it('keeps the words of a drawing with one piece of text in a figure', async () => {
      const document = await parse(
        page(
          `<figure class="ltx_figure">${drawing('pic1', piece('You are a judge.'))}<figcaption>A prompt.</figcaption></figure>`,
        ),
      );
      expect(blocks(document.body)).toEqual([
        { caption: 'A prompt.', type: 'figure' },
        { text: 'You are a judge.', type: 'paragraph' },
      ]);
    });

    it('leaves a diagram out with a warning, its thumbnails no pictures of the figure (#129)', async () => {
      // 2607.26304v1: a TikZ figure with four small images set in it.
      const document = await parse(
        page(
          `<figure id="F1" class="ltx_figure">${diagram('F1.pic1')}<figcaption><span class="ltx_tag">Figure 1: </span>Overview.</figcaption></figure>
          <div class="ltx_para">${diagram('p1.pic1')}</div>
          <div class="ltx_para"><p class="ltx_p">Text ${drawing('p2.pic1', '')} on.</p></div>`,
        ),
      );
      expect(blocks(document.body)).toEqual([
        { caption: 'Overview.', id: 'F1', label: 'Figure 1', type: 'figure' },
        { text: 'Text on.', type: 'paragraph' },
      ]);
      expect(warningsOf(document)).toEqual([leftOut('F1.pic1'), leftOut('p1.pic1')]);
    });

    it('keeps the number set in a circle in its sentence', async () => {
      // 2612.46607v1 points at the parts of its Figure 1 so.
      const document = await parse(
        page(
          `<div class="ltx_para"><p class="ltx_p">The decoder (component ${drawing('p1.pic1', piece('1'))} in Figure 1).</p></div>`,
        ),
      );
      expect(blocks(document.body)).toEqual([
        { text: 'The decoder (component 1 in Figure 1).', type: 'paragraph' },
      ]);
      expect(document.diagnostics.warnings).toEqual([]);
    });

    it('reads frames in frames in time linear in their text', async () => {
      const nested = (n: number) => {
        let content = spanPara('word '.repeat(n));
        for (let depth = 0; depth < 20; depth++)
          content = drawing(`d${depth}`, piece(minipage(content)));
        return page(`<div class="ltx_para">${content}</div>`);
      };
      await expectLinear(nested, parse, { from: 2_000, to: 32_000 });
    });
  });

  describe('a caption in a float of its own (#104)', () => {
    const tabular = (cell: string) =>
      `<table class="ltx_tabular"><tbody><tr><td class="ltx_td">${cell}</td></tr></tbody></table>`;
    const captionOnly = (id: string, label: string, content = '') =>
      `<figure id="${id}" class="ltx_table">${content}<figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_table">${label}: </span>Cap.</figcaption></figure>`;
    const read = (id: string, label: string, cell: string) => ({
      caption: 'Cap.',
      headerRows: 0,
      id,
      label,
      rows: [[cell]],
      type: 'table',
    });
    const bodyOf = async (content: string) => blocks((await parse(page(content))).body);

    it('names the table on either side of it', async () => {
      // 2612.40097v1 sets each table's caption after it, 2612.40092v1 before it.
      expect(await bodyOf(tabular('a') + captionOnly('T1', 'Table 1'))).toEqual([
        read('T1', 'Table 1', 'a'),
      ]);
      expect(
        await bodyOf(
          captionOnly('T1', 'Table 1') +
            tabular('a') +
            captionOnly('T2', 'Table 2') +
            tabular('b') +
            tabular('c'),
        ),
      ).toEqual([
        read('T1', 'Table 1', 'a'),
        read('T2', 'Table 2', 'b'),
        { headerRows: 0, rows: [['c']], type: 'table' },
      ]);
    });

    it('names the table in the next cell of a figure float', async () => {
      expect(
        await bodyOf(
          `<figure class="ltx_figure"><div>${captionOnly('T1', 'Table 1')}</div><div>${tabular('a')}</div>
          <figure id="F2" class="ltx_figure"><img src="a.png"><figcaption><span class="ltx_tag">Figure 2: </span>Fig.</figcaption></figure></figure>`,
        ),
      ).toEqual([
        read('T1', 'Table 1', 'a'),
        { caption: 'Fig.', href: 'a.png', id: 'F2', label: 'Figure 2', type: 'figure' },
      ]);
    });

    it('names the table beside it in a float whose own caption heads them all', async () => {
      const parts =
        captionOnly('T5a', '(a)') + tabular('a') + captionOnly('T5b', '(b)') + tabular('b');
      expect(await bodyOf(captionOnly('T5', 'Table 5', parts))).toEqual([
        { text: '**Table 5.** Cap.', type: 'paragraph' },
        read('T5a', '(a)', 'a'),
        read('T5b', '(b)', 'b'),
      ]);
      // The float's caption is that of the table no other one names.
      expect(
        await bodyOf(
          captionOnly('T1', 'Table 1', tabular('a') + tabular('b') + captionOnly('T2', 'Table 2')),
        ),
      ).toEqual([read('T1', 'Table 1', 'a'), read('T2', 'Table 2', 'b')]);
    });

    it('stays a table with no rows where none is beside it, and warns', async () => {
      const document = await parse(
        page(
          `${tabular('a')}<div class="ltx_para"><p class="ltx_p">Text.</p></div>${captionOnly('T1', 'Table 1')}`,
        ),
      );
      expect(blocks(document.body).at(-1)).toEqual({
        caption: 'Cap.',
        headerRows: 0,
        id: 'T1',
        label: 'Table 1',
        rows: [],
        type: 'table',
        unextractable: 'no-rows',
      });
      expect(document.diagnostics.warnings).toEqual([
        { code: 'table-unextractable', message: 'Table 1 has no rows', where: 'T1' },
      ]);
    });

    it('keeps the figure set beside a table in one float (#128)', async () => {
      const panel = `<figure id="F2" class="ltx_figure ltx_figure_panel"><img src="a.png"><figcaption><span class="ltx_tag">Figure 2: </span>Fig.</figcaption></figure>`;
      const shown = {
        caption: 'Fig.',
        href: 'a.png',
        id: 'F2',
        label: 'Figure 2',
        type: 'figure',
      };
      expect(
        await bodyOf(
          `<figure class="ltx_table"><div>${captionOnly('T1', 'Table 1', tabular('a'))}</div><div>${panel}</div></figure>`,
        ),
      ).toEqual([read('T1', 'Table 1', 'a'), shown]);
      // The table's caption on the float itself.
      expect(await bodyOf(captionOnly('T1', 'Table 1', panel + tabular('a')))).toEqual([
        shown,
        read('T1', 'Table 1', 'a'),
      ]);
    });
  });

  it('heads a theorem box with its label and title, not the punctuation set after them', async () => {
    const box = (tag: string, style: string, name = '') =>
      `<div class="ltx_theorem"><h6 class="ltx_title ltx_runin ltx_title_theorem"><span class="ltx_tag ltx_tag_theorem">
        <span class="ltx_text ltx_font_bold">${tag}</span></span>${name}<span class="ltx_text ${style}">.</span></h6>
        <div class="ltx_para"><p class="ltx_p">Body.</p></div></div>`;
    const document = await parse(
      page(
        box('Theorem 1', 'ltx_font_bold') +
          box('Remark 2', 'ltx_font_italic') +
          box(
            'Theorem 3',
            'ltx_font_bold',
            '<span class="ltx_text ltx_font_bold"> (Informal)</span>',
          ),
      ),
    );
    expect(blocks(document.body).map((b) => b.type === 'box' && [b.label, b.title])).toEqual([
      ['Theorem 1', undefined],
      ['Remark 2', undefined],
      ['Theorem 3', '(Informal)'],
    ]);
    expect(toMarkdown(document)).toContain('> **Theorem 3 (Informal)**\n>\n> Body.');
  });

  it('writes a listing line by line, with math as TeX and no line numbers or layout whitespace', async () => {
    const line = (n: number, content: string) =>
      `<div class="ltx_listingline">
            <span class="ltx_tag ltx_tag_listingline">${n}</span>
          ${content}
      </div>`;
    const document = await parse(
      page(`<div class="ltx_listing">${line(1, 'Input: mesh <math alttext="\\mathcal{M}"><semantics><mi>ℳ</mi><annotation encoding="application/x-tex">\\mathcal{M}</annotation></semantics></math>')}
        ${line(2, '<span class="ltx_text">\u00a0\u00a0return</span>\u00a0x')}</div>`),
    );
    expect(blocks(document.body)).toEqual([
      { text: 'Input: mesh $\\mathcal{M}$\n  return x', type: 'code' },
    ]);
  });
});

describe('tabular row groups (#46)', () => {
  const td = (text: string, attrs = '') => `<span class="ltx_td"${attrs}>${text}</span>`;
  const tr = (...cells: string[]) => `<span class="ltx_tr">${cells.join('')}</span>`;
  const group = (kind: string, ...rows: string[]) =>
    `<span class="ltx_${kind}">${rows.join('')}</span>`;

  /** The one table of a page whose float holds a span tabular of `content`. */
  async function readTabular(content: string) {
    const document = await parse(
      page(`<figure id="T1" class="ltx_table"><span class="ltx_tabular">${content}</span>
        <figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_table">Table 1: </span>Runs.</figcaption></figure>`),
    );
    const [table] = blocks(document.body).filter((block) => block.type === 'table');
    return table?.type === 'table' ? { headerRows: table.headerRows, rows: table.rows } : {};
  }

  it('ends a rowspan at the end of its ltx_thead or ltx_tbody, nested ones included', async () => {
    expect(
      await readTabular(
        group('thead', tr(td('Model', ' rowspan="2"'), td('Score'))) +
          group(
            'tbody',
            tr(td('A', ' rowspan="0"'), td('1')),
            group('tbody', tr(td('B', ' rowspan="2"'), td('2'))),
            tr(td('C'), td('3')),
          ),
      ),
    ).toEqual({
      headerRows: 1,
      rows: [
        ['Model', 'Score'],
        ['A', '1'],
        ['B', '2'],
        ['C', '3'],
      ],
    });
  });

  it('puts the rows of an ltx_tfoot after every body row, a nested one included (#81)', async () => {
    expect(
      (
        await readTabular(
          group('tfoot', tr(td('F', ' rowspan="0"'), td('1')), tr(td('2'))) +
            group('tbody', tr(td('A'), td('B')), group('tfoot', tr(td('G'), td('3')))) +
            group('tbody', tr(td('C'), td('D'))),
        )
      ).rows,
    ).toEqual([
      ['A', 'B'],
      ['C', 'D'],
      ['F', '1'],
      ['F', '2'],
      ['G', '3'],
    ]);
  });
});

describe('inline text', () => {
  it('escapes a tag-like token the source wrote as entities', async () => {
    // The DOM splits text at each entity: `<`, `bos`, `>` arrive as separate nodes.
    const document = await parse(
      page(`<div class="ltx_para"><p class="ltx_p">Tokens &lt;bos&gt; and a&lt;b.</p>
        <table class="ltx_tabular"><tbody><tr class="ltx_tr"><td class="ltx_td">
        <span class="ltx_p">&lt;bos&gt;, safe</span></td></tr></tbody></table></div>`),
    );
    const [paragraph, table] = blocks(document.body);
    expect(paragraph).toEqual({ text: 'Tokens \\<bos> and a\\<b.', type: 'paragraph' });
    expect(table?.type === 'table' && table.rows).toEqual([['\\<bos>, safe']]);
  });

  it('collects a note set outside any paragraph without leaving its mark behind', async () => {
    const note = (text: string) =>
      `<span class="ltx_note ltx_role_footnote"><sup class="ltx_note_mark">†</sup><span class="ltx_note_outer">
        <span class="ltx_note_content"><sup class="ltx_note_mark">†</sup>${text}</span></span></span>`;
    const document = await parse(
      page(`${note('Corresponding author.')}
        <section id="S1" class="ltx_section">${heading(2, '1', 'Introduction')}
        <div class="ltx_para"><p class="ltx_p">Text.${note('A note in the text.')}</p></div></section>`),
    );
    expect(blocks(document.body)).toEqual([{ text: 'Text.^†', type: 'paragraph' }]);
    expect(document.footnotes.map((fn) => fn.text)).toEqual([
      'Corresponding author.',
      'A note in the text.',
    ]);
  });

  it('links a \\url and keeps one with no scheme as written', async () => {
    const url = (href: string) =>
      `<a href="${href}" class="ltx_ref ltx_url ltx_font_typewriter">${href}</a>`;
    const document = await parse(
      page(`<div class="ltx_para"><p class="ltx_p">See ${url('https://example.org/a_b')} or
        ${url('example.org/c')}; run <span class="ltx_text ltx_font_typewriter">make</span>.</p></div>`),
    );
    expect(blocks(document.body)).toEqual([
      {
        text: 'See <https://example.org/a_b> or `example.org/c`; run `make`.',
        type: 'paragraph',
      },
    ]);
  });

  it('unwraps a DOI link LaTeXML prefixed twice', async () => {
    // A BibTeX `doi` field that already held a URL.
    const document = await parse(
      page(`<div class="ltx_para"><p class="ltx_p">See
        <a href="https://dx.doi.org/https://doi.org/10.1201/9781439894552" class="ltx_ref">the book</a>.</p></div>`),
    );
    expect(blocks(document.body)).toEqual([
      { text: 'See [the book](https://doi.org/10.1201/9781439894552).', type: 'paragraph' },
    ]);
  });
});

describe('MathML with no TeX', () => {
  const squared = '<math><msup><mi>x</mi><mn>2</mn></msup></math>';

  it('linearizes it inline, in a listing line, and in an equation row', async () => {
    const document = await parse(
      page(`<div class="ltx_para"><p class="ltx_p">Value ${squared} is measured.</p></div>
        <div class="ltx_listing"><div class="ltx_listingline">Input: <math><msub><mi>x</mi><mi>i</mi></msub></math></div></div>
        <table id="S1.E1" class="ltx_equation ltx_eqn_table"><tbody><tr class="ltx_equation ltx_eqn_row">
        <td class="ltx_eqn_cell">${squared}</td>
        <td class="ltx_eqn_cell ltx_eqn_eqno"><span class="ltx_tag ltx_tag_equation">(1)</span></td></tr></tbody></table>`),
    );
    expect(blocks(document.body)).toEqual([
      { text: 'Value $x^2$ is measured.', type: 'paragraph' },
      { text: 'Input: $x_i$', type: 'code' },
      { id: 'S1.E1', label: '(1)', tex: 'x^2', type: 'formula' },
    ]);
  });

  it('prefers the TeX annotation, then the alttext, as before', async () => {
    const document = await parse(
      page(`<div class="ltx_para"><p class="ltx_p">A <math alttext="y^{2}"><semantics><msup><mi>x</mi><mn>2</mn></msup>
        <annotation encoding="application/x-tex">x^{2}</annotation></semantics></math>,
        B <math alttext="z"><mi>q</mi></math>.</p></div>`),
    );
    expect(blocks(document.body)).toEqual([{ text: 'A $x^{2}$, B $z$.', type: 'paragraph' }]);
  });

  it('decodes the entities in a TeX annotation', async () => {
    // cyanheads/arxiv-mcp-server#4; the corpus entity invariant skips math, so this pins it.
    const document = await parse(
      page(`<div class="ltx_para"><p class="ltx_p">If <math alttext="a&lt;b"><semantics><mi>a</mi>
        <annotation encoding="application/x-tex">a &lt; b &amp;&amp; c</annotation></semantics></math> holds.</p></div>`),
    );
    expect(blocks(document.body)).toEqual([{ text: 'If $a < b && c$ holds.', type: 'paragraph' }]);
  });

  it('writes nothing for math whose linearization is empty', async () => {
    const document = await parse(
      page(`<div class="ltx_para"><p class="ltx_p">Value <math><mphantom><mi>x</mi></mphantom></math> is.</p></div>
        <div class="ltx_listing"><div class="ltx_listingline">Input: <math><mrow></mrow></math></div></div>`),
    );
    expect(blocks(document.body)).toEqual([
      { text: 'Value is.', type: 'paragraph' },
      { text: 'Input:', type: 'code' },
    ]);
  });

  it('reads 100,000 nested rows, keeping their text', async () => {
    const deep = `<math>${'<mrow>'.repeat(100_000)}<mi>x</mi>${'</mrow>'.repeat(100_000)}</math>`;
    const document = await parse(
      page(`<div class="ltx_para"><p class="ltx_p">Value ${deep} is measured.</p></div>`),
    );
    expect(blocks(document.body)).toEqual([{ text: 'Value $x$ is measured.', type: 'paragraph' }]);
  });
});

describe('a face set back inside emphasis', () => {
  const texts = async (content: string) =>
    blocks(
      (await parse(page(`<div class="ltx_para"><p class="ltx_p">${content}</p></div>`))).body,
    ).map((block) => block.type === 'paragraph' && block.text);

  it('ends the bold or the italics where the source sets the plain face back', async () => {
    // 2612.40073v1 opens each caption in bold so; 2612.45123v1 defines terms upright in italics.
    expect(
      await texts(
        '<span class="ltx_font_bold">Fixed recipe.<span class="ltx_font_medium"> Settings of all runs.</span></span>',
      ),
    ).toEqual(['**Fixed recipe.** Settings of all runs.']);
    expect(
      await texts(
        '<em class="ltx_emph ltx_font_italic">The <span class="ltx_font_upright">depth estimate</span> is</em>',
      ),
    ).toEqual(['*The* depth estimate *is*']);
  });

  it('keeps code, and emphasis with no space around it, inside', async () => {
    expect(
      await texts(
        '<em class="ltx_emph">run <span class="ltx_font_typewriter ltx_font_upright">x</span> now</em>',
      ),
    ).toEqual(['*run `x` now*']);
    expect(
      await texts(
        '<em class="ltx_emph">“<span class="ltx_font_bold ltx_font_upright">no</span>”</em>',
      ),
    ).toEqual(['*“**no**”*']);
  });
});

describe('text split across spans', () => {
  const span = (parts: string[]) =>
    parts.map((part) => `<span class="ltx_text">${part}</span>`).join('');

  /** Every field a LaTeXML page writes inline Markdown into, each holding `split`. */
  async function fields(split: string): Promise<string[]> {
    const document = await parse(
      `<html><body><article class="ltx_document"><h1 class="ltx_title ltx_title_document">T ${split}</h1>
      <section id="S1" class="ltx_section"><h2 class="ltx_title">H ${split}</h2>
      <div class="ltx_para"><p class="ltx_p">P ${split}<span class="ltx_note ltx_role_footnote"><sup class="ltx_note_mark">1</sup>
      <span class="ltx_note_outer"><span class="ltx_note_content"><sup class="ltx_note_mark">1</sup>N ${split}</span></span></span></p></div>
      <figure id="F1" class="ltx_figure"><img src="a.png"><figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_figure">Figure 1: </span>C ${split}</figcaption></figure>
      <table class="ltx_tabular"><tr class="ltx_tr"><td class="ltx_td">D ${split}</td></tr></table>
      <div class="ltx_theorem"><h6 class="ltx_title ltx_runin"><span class="ltx_tag">Theorem 1</span> (M ${split})</h6>
      <div class="ltx_para"><p class="ltx_p">Body.</p></div></div></section>
      <section class="ltx_bibliography"><ul class="ltx_biblist"><li class="ltx_bibitem" id="bib.bib1">
      <span class="ltx_tag ltx_tag_bibitem">[1]</span><span class="ltx_bibblock">R ${split}</span></li></ul></section>
      </article></body></html>`,
    );
    const [section] = document.body;
    const [paragraph, figure, table, box] = section?.blocks ?? [];
    return [
      document.metadata.title ?? '',
      section?.title ?? '',
      paragraph?.type === 'paragraph' ? paragraph.text : '',
      document.footnotes[0]?.text ?? '',
      figure?.type === 'figure' ? (figure.caption ?? '') : '',
      table?.type === 'table' ? (table.rows[0]?.[0] ?? '') : '',
      box?.type === 'box' ? (box.title ?? '') : '',
      document.references[0]?.text ?? '',
    ];
  }

  it.each([
    [['&lt;', 'img src=x onerror=alert(1)&gt;'], '\\<img src=x onerror=alert(1)>'],
    [['[click]', '(javascript:alert(1))'], '[click\\](javascript:alert(1))'],
    [['\\', '&lt;img src=x onerror=alert(1)&gt;'], '\\\\\\<img src=x onerror=alert(1)>'],
    [['&lt;', 'javascript:alert(1)&gt;'], '\\<javascript:alert(1)>'],
    [['!', '[x]', '(https://example.org/a.png)'], '\\![x](https://example.org/a.png)'],
    [['&lt;', '!-- hidden --&gt;'], '\\<!-- hidden -->'],
  ])('writes %j as text in every field, however the spans split it', async (parts, written) => {
    expect(await fields(span(parts))).toEqual([
      `T ${written}`,
      `H ${written}`,
      `P ${written}^1`,
      `N ${written}`,
      `C ${written}`,
      `D ${written}`,
      `(M ${written})`,
      `R ${written}`,
    ]);
  });
});

describe('author names', () => {
  it('splits names listed in one personname, and keeps a surname-first name whole', async () => {
    const authorsOf = async (names: string) =>
      (
        await parse(
          page(
            `<div class="ltx_authors"><span class="ltx_creator ltx_role_author"><span class="ltx_personname">${names}</span></span></div>`,
          ),
        )
      ).metadata.authors;
    expect(await authorsOf('Alice Smith, Bob Jones and Carol White')).toEqual([
      { name: 'Alice Smith' },
      { name: 'Bob Jones' },
      { name: 'Carol White' },
    ]);
    expect(await authorsOf('Smith, J.')).toEqual([{ name: 'Smith, J.' }]);
  });
});

describe('front matter at document size', () => {
  /** One author with `n` affiliation lines, each distinct, or all the same. */
  const affiliated = (n: number, distinct = true) =>
    page(
      `<div class="ltx_authors"><span class="ltx_creator ltx_role_author"><span class="ltx_personname">An Author${Array.from(
        { length: n },
        (_, i) =>
          `<br class="ltx_break">Department of Applied Mathematics, University ${String(distinct ? i : 0).padStart(6, '0')}`,
      ).join('')}</span></span></div><div class="ltx_para"><p class="ltx_p">Text.</p></div>`,
    );

  it('lists each affiliation once, in order of first mention, and indexes authors into it', async () => {
    const creator = (name: string, ...lines: string[]) =>
      `<span class="ltx_creator ltx_role_author"><span class="ltx_personname">${[name, ...lines].join('<br class="ltx_break">')}</span></span>`;
    const document = await parse(
      page(
        `<div class="ltx_authors">${creator('A One', 'X', 'Y')}${creator('B Two', 'Y', 'Z', 'X')}${creator('C Three', 'Z', 'Z')}</div>`,
      ),
    );
    expect(document.metadata.affiliations).toEqual(['X', 'Y', 'Z']);
    expect(document.metadata.authors?.map((a) => a.affiliations)).toEqual([[0, 1], [1, 2, 0], [2]]);
  });

  it('reads 50,000 distinct affiliation lines in time linear in their count', async () => {
    await expectLinear(affiliated, parse, { from: 3_125, to: 50_000 });
    const { affiliations, authors } = (await parse(affiliated(50_000))).metadata;
    expect(affiliations).toHaveLength(50_000);
    expect(authors?.[0]?.affiliations).toEqual(affiliations?.map((_, i) => i));
  }, 60_000);
});

describe('document-sized lists', () => {
  it('reads a paragraph of footnotes in time linear in their number', async () => {
    const words = ' word'.repeat(50);
    const note = (i: number) =>
      `<span class="ltx_note ltx_role_footnote"><sup class="ltx_note_mark">${i}</sup><span class="ltx_note_outer"><span class="ltx_note_content"><sup class="ltx_note_mark">${i}</sup>Note ${i}.</span></span></span>`;
    const notes = (n: number) =>
      page(
        `<div class="ltx_para"><p class="ltx_p">${Array.from({ length: n }, (_, i) => `${note(i)}${words}`).join('')}</p></div>`,
      );
    const document = await parse(notes(3));
    // The first note has no text before it for its mark to follow.
    expect(blocks(document.body)).toEqual([
      { text: `${words.trim()}^1${words}^2${words}`, type: 'paragraph' },
    ]);
    expect(document.footnotes.map((fn) => fn.text)).toEqual(['Note 0.', 'Note 1.', 'Note 2.']);
    await expectLinear(notes, parse, { from: 500, to: 8_000 });
  }, 60_000);

  /** V8 rejects a call spreading ~120,000 arguments, so the case runs past that on Node. */
  it('reads a paragraph block of 200,000 paragraphs', async () => {
    const document = await parse(
      page(
        `<section class="ltx_section" id="S1"><h2 class="ltx_title ltx_title_section">Intro</h2><div class="ltx_para">${'<p class="ltx_p">x</p>'.repeat(200_000)}</div></section>`,
      ),
    );
    expect(blocks(document.body)).toHaveLength(200_000);
  });
});

describe('long unclosed runs', () => {
  const bibitem = (entry: string) =>
    `<section class="ltx_bibliography"><ul class="ltx_biblist"><li class="ltx_bibitem" id="bib.bib1"><span class="ltx_tag ltx_tag_bibitem">[1]</span><span class="ltx_bibblock">${entry}</span></li></ul></section>`;
  const theorem = (title: string) =>
    `<div class="ltx_theorem"><h6 class="ltx_title ltx_runin"><span class="ltx_tag">Theorem 1</span>${title}</h6><div class="ltx_para"><p class="ltx_p">Body.</p></div></div>`;
  const listing = (line: string) =>
    `<div class="ltx_listing"><div class="ltx_listingline">${line}</div></div>`;
  const watermarked = (watermark: string) =>
    page('<p class="ltx_p">Text.</p>').replace(
      '<div class="ltx_page_main">',
      `<div class="ltx_page_main"><div id="watermark-tr">${watermark}</div>`,
    );
  it.each([
    ['a <pre> of spaces', (n: number) => page(`<pre>a${' '.repeat(n)}b</pre>`)],
    ['a listing line of spaces', (n: number) => page(listing(`a${' '.repeat(n)}b`))],
    ['a listing line of no-break spaces', (n: number) => page(listing(`a${' '.repeat(n)}b`))],
    ['a theorem title of dots', (n: number) => page(theorem(`a${'.'.repeat(n)}b`))],
    ['a DOI run', (n: number) => page(bibitem(`A work. ${'10.1234/.'.repeat(n / 8)}"`))],
    ['a watermark of brackets', (n: number) => watermarked('arXiv:1234.12345 ['.repeat(n / 16))],
  ])('reads a page in time linear in %s that closes nothing', async (_, html) => {
    await expectLinear(html, parse, { from: 2_000, to: 512_000 });
  });

  it('reads the watermark, a theorem title, a listing, and a DOI as before', async () => {
    const document = await parse(
      watermarked('arXiv:2401.04088v1 [cs.LG] 08 Jan 2024').replace(
        '<p class="ltx_p">Text.</p>',
        theorem(' (Informal).:') + listing('a  b  \n  c ') + bibitem('A work. doi:10.1234/AB.5.'),
      ),
    );
    expect(document.metadata).toMatchObject({
      identifiers: { arxiv: '2401.04088v1' },
      published: { day: 8, month: 1, year: 2024 },
    });
    expect(blocks(document.body).map((block) => block.type === 'box' && block.title)).toContain(
      '(Informal)',
    );
    expect(blocks(document.body)).toContainEqual({ text: 'a  bc', type: 'code' });
    expect(document.references[0]?.doi).toBe('10.1234/ab.5');
  });

  it.each([
    ['10.1002/(SICI)1097-4636(199907)', '10.1002/(sici)1097-4636(199907)'],
    ['(doi: 10.1234/xyz).', '10.1234/xyz'],
    ['"10.1234/abc".', '10.1234/abc'],
    ['doi: 10.1234/abc: more', '10.1234/abc'],
  ])('reads the DOI in a bibitem %j without what closes it', async (text, doi) => {
    const document = await parse(page(bibitem(`A work. ${text}`)));
    expect(document.references[0]?.doi).toBe(doi);
  });
});

describe('reference arXiv IDs (#65)', () => {
  const bibitem = (entry: string) =>
    `<section class="ltx_bibliography"><ul class="ltx_biblist"><li class="ltx_bibitem" id="bib.bib1"><span class="ltx_tag ltx_tag_bibitem">[1]</span><span class="ltx_bibblock">${entry}</span></li></ul></section>`;
  const reference = async (entry: string) => (await parse(page(bibitem(entry)))).references[0];
  const link = (href: string) => `<a href="${href}" class="ltx_ref ltx_url">${href}</a>`;

  it('keeps a labelled new-style ID with its version, and a link as the URL', async () => {
    expect(await reference('C. Author. Newer. arXiv:2105.00001v2.')).toMatchObject({
      arxiv: '2105.00001v2',
    });
    expect(
      await reference(`B. Author. New. ${link('https://arxiv.org/abs/2105.00001')}.`),
    ).toMatchObject({ url: 'https://arxiv.org/abs/2105.00001' });
  });

  it.each([
    ['A. Author. Old paper. arXiv:hep-th/9711200, 1997.', 'hep-th/9711200'],
    ['A. Author. Knots. arXiv:math.GT/0309136.', 'math/0309136'],
    ['A. Author. Old paper. Nucl. Phys. B 1 (1998) 1, hep-th/9711200.', 'hep-th/9711200'],
    ['A. Author. arXiv:cond-mat/0501001v2.', 'cond-mat/0501001v2'],
    ['C. Author. arXiv preprint arXiv:1706.03762, 2017.', '1706.03762'],
    [`B. Author. New. ${link('https://arxiv.org/abs/2105.00001')}.`, '2105.00001'],
    [`B. Author. New. ${link('https://arxiv.org/abs/2105.00001v3')}.`, '2105.00001v3'],
    [`B. Author. New. ${link('https://arxiv.org/pdf/2105.00001')}.`, '2105.00001'],
    [`B. Author. Old. ${link('http://arxiv.org/abs/hep-th/9711200')}.`, 'hep-th/9711200'],
  ])('reads the arXiv ID in %j', async (entry, arxiv) => {
    expect((await reference(entry))?.arxiv).toBe(arxiv);
  });

  it.each([
    'D. Author. Data and/1234567 samples.',
    'D. Author. arXiv:foo-bar/9901001.',
    'D. Author. A preprint, hep-th/0805123.',
    'D. Author. Phys. Rev. 1999.12345 (2001).',
    `E. Author. ${link('https://example.org/abs/2105.00001')}.`,
  ])('reads no arXiv ID in %j', async (entry) => {
    expect((await reference(entry))?.arxiv).toBeUndefined();
  });

  it('reads the arXiv ID an arXiv DOI names, after one the entry prints or links (#76)', async () => {
    expect(
      await reference(`A. Author. A paper. ${link('https://doi.org/10.48550/ARXIV.2105.00001')}.`),
    ).toMatchObject({ arxiv: '2105.00001', doi: '10.48550/arxiv.2105.00001' });
    expect(
      await reference(
        `A. Author. A paper. ${link('https://doi.org/10.48550/arXiv.2105.00001')} ${link('https://arxiv.org/abs/2105.00001v3')}.`,
      ),
    ).toMatchObject({ arxiv: '2105.00001v3' });
    expect(
      (await reference(`A. Author. ${link('https://doi.org/10.48550/zenodo.123')}.`))?.arxiv,
    ).toBeUndefined();
  });

  it('reads no ID from a back-link to the citing paper itself', async () => {
    const result = await parseLatexml(
      page(
        bibitem(
          'A. Author. A blog post. <a href="https://example.org/post" class="ltx_ref">Link</a>. ' +
            'Cited by: <a href="#S1.p1.1" class="ltx_ref">§1</a>.',
        ),
      ),
      { baseUrl: 'https://arxiv.org/html/2604.21816v1' },
    );
    expect(result.ok && result.document.references[0]).toMatchObject({
      url: 'https://example.org/post',
    });
    expect(result.ok && result.document.references[0]?.arxiv).toBeUndefined();
  });

  it.each([
    ['https://arxiv.org/abs/2604.21816v1', '#S1.p1.1'],
    ['https://ar5iv.org/abs/2604.21816', '#bib.bib2'],
    ['https://arxiv.org/abs/2604.21816v1', ''],
    ['https://ar5iv.org/abs/2604.21816', '?context=cs'],
    ['https://arxiv.org/html/2604.21816v1', ''],
  ])(
    'reads neither an ID nor a URL from a link to the page at %s itself (%j)',
    async (baseUrl, href) => {
      const result = await parseLatexml(
        page(bibitem(`A. Author. A talk. Cited by: <a href="${href}" class="ltx_ref">§1</a>.`)),
        { baseUrl },
      );
      const reference = result.ok ? result.document.references[0] : undefined;
      expect(reference?.text).toContain('A talk');
      expect(reference?.arxiv).toBeUndefined();
      expect(reference?.url).toBeUndefined();
    },
  );

  it('reads the ID an entry prints before the one its link names', async () => {
    expect(
      await reference(
        'C. Author. arXiv:2105.00001v2. <a href="https://arxiv.org/abs/2105.00001">link</a>.',
      ),
    ).toMatchObject({ arxiv: '2105.00001v2', url: 'https://arxiv.org/abs/2105.00001' });
  });

  it('reads an old-style ID from the watermark or page URL without its subject class', async () => {
    const watermarked = page('<p class="ltx_p">Text.</p>').replace(
      '<div class="ltx_page_main">',
      '<div class="ltx_page_main"><div id="watermark-tr">arXiv:math.GT/0309136v1 [math.GT] 8 Sep 2003</div>',
    );
    const fromWatermark = await parse(watermarked);
    expect(fromWatermark.metadata).toMatchObject({
      identifiers: { arxiv: 'math/0309136v1' },
      published: { day: 8, month: 9, year: 2003 },
    });
    expect(toMarkdown(fromWatermark)).toContain('arXiv: math/0309136v1');

    for (const [baseUrl, arxiv] of [
      ['https://ar5iv.labs.arxiv.org/html/math.GT/0309136', 'math/0309136'],
      ['https://ar5iv.labs.arxiv.org/html/hep-th/9711200', 'hep-th/9711200'],
      ['https://arxiv.org/html/2407.01449v6', '2407.01449v6'],
    ] as const) {
      const result = await parseLatexml(page('<p class="ltx_p">Text.</p>'), { baseUrl });
      expect(result.ok && result.document.metadata.identifiers).toEqual({ arxiv });
    }
  });

  describe('the watermark', () => {
    const stamped = (watermark: string) =>
      page('<p class="ltx_p">Text.</p>').replace(
        '<div class="ltx_page_main">',
        `<div class="ltx_page_main"><div id="watermark-tr">${watermark}</div>`,
      );

    it('reads a stamp with no subject class, as arXiv prints it for an archive without classes', async () => {
      const document = await parse(stamped('arXiv:hep-th/9901001v2 10 May 1999'));
      expect(document.metadata).toMatchObject({
        identifiers: { arxiv: 'hep-th/9901001v2' },
        published: { day: 10, month: 5, year: 1999 },
      });
      expect(toMarkdown(document)).toContain('arXiv: hep-th/9901001v2');
    });

    it('reads no ID or date from a stamp whose ID is not one, and reads a later one that is', async () => {
      for (const watermark of [
        'arXiv:foo-bar/9901001 [hep-th] 10 May 1999',
        'arXiv:2105.00001v0 [cs.LG] 1 May 2021',
        'arXiv:hep-th/9901001v 2 May 1999',
      ]) {
        const document = await parse(stamped(watermark));
        expect(document.metadata.identifiers).toBeUndefined();
        expect(document.metadata.published).toBeUndefined();
      }
      const later = await parse(
        stamped('arXiv:foo-bar/9901001 [x] 1 Jan 2000; arXiv:2401.04088v1 [cs.LG] 08 Jan 2024'),
      );
      expect(later.metadata).toMatchObject({
        identifiers: { arxiv: '2401.04088v1' },
        published: { day: 8, month: 1, year: 2024 },
      });
    });

    it('takes the ID from the page URL but no date when the stamp is not one', async () => {
      const result = await parseLatexml(stamped('arXiv:foo-bar/9901001 [hep-th] 10 May 1999'), {
        baseUrl: 'https://arxiv.org/html/2407.01449v6',
      });
      expect(result.ok && result.document.metadata.identifiers).toEqual({ arxiv: '2407.01449v6' });
      expect(result.ok && result.document.metadata.published).toBeUndefined();
    });

    it.each([
      ['stamps with no subject class', 'arXiv:hep-th/9901001v2 '],
      ['labels and spaces', 'arXiv: '],
    ])('reads a page in time linear in a watermark of %s', async (_, run) => {
      await expectLinear((n) => stamped(run.repeat(n / run.length)), parse, {
        from: 2_000,
        to: 512_000,
      });
    });
  });

  it.each([
    ['arXiv: labels with no ID', 'arXiv: '],
    ['a digit run', '1'],
    ['a run of /-separated archives', 'hep-th/'],
    ['a run of arxiv.org links', 'arxiv.org/abs/'],
  ])('reads a bibitem in time linear in %s', async (_, run) => {
    await expectLinear((n) => page(bibitem(`A work. ${run.repeat(n / run.length)}`)), parse, {
      from: 2_000,
      to: 512_000,
    });
  });
});
