/**
 * @fileoverview `parseHtml` on synthetic publisher pages: interstitial detection,
 * front matter from meta tags, the section outline and the run after the title, landing
 * pages, page furniture, math with and without TeX, text split across elements, figures
 * and tables read whole, citation markers, reference lists, and the time and depth
 * bounds on hostile markup.
 * @module tests/formats/html/html.test
 */
import { describe, expect, it } from 'vitest';
import { parseHtml } from '../../../src/formats/html/index.js';
import { standInFailure } from '../../../src/html/interstitial.js';
import type { Block, ScholarlyDocument, Section } from '../../../src/model/document.js';
import { toMarkdown, toSections, toText } from '../../../src/render/index.js';
import { expectLinear } from '../../linear.js';

/** `text` with every character a regular expression gives meaning to escaped. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const META = [
  '<meta name="citation_title" content="A study of things">',
  '<meta name="citation_author" content="Doe, Jane">',
  '<meta name="citation_author_institution" content="University of Somewhere">',
  '<meta name="citation_author_orcid" content="https://orcid.org/0000-0002-1825-0097">',
  '<meta name="citation_author" content="Richard Roe">',
  '<meta name="citation_doi" content="doi:10.1234/ABC.5">',
  '<meta name="citation_journal_title" content="Journal of Tests">',
  '<meta name="citation_volume" content="7">',
  '<meta name="citation_firstpage" content="10">',
  '<meta name="citation_lastpage" content="20">',
  '<meta name="citation_publication_date" content="2024/05/12">',
].join('');

function page(main: string, extra = ''): string {
  return `<!doctype html><html lang="en"><head><title>A study of things</title>${META}${extra}</head><body>
    <header><nav><a href="/">Home</a></nav></header>
    <main><article>
      <h1>A study of things</h1>
      <p class="authors">Jane Doe, Richard Roe</p>
      ${main}
    </article></main>
    <footer>Copyright notice</footer></body></html>`;
}

const PROSE = 'Enough prose to make this region the article. '.repeat(8);

async function parse(html: string): Promise<ScholarlyDocument> {
  const result = await parseHtml(html, { baseUrl: 'https://example.org/articles/1' });
  if (!result.ok) throw new Error(`${result.error.reason}: ${result.error.message}`);
  return result.document;
}

function blocks(sections: Section[]): Block[] {
  return sections.flatMap((section) => [...section.blocks, ...blocks(section.sections)]);
}

describe('interstitials', () => {
  it('reports a Cloudflare challenge as blocked', async () => {
    const result = await parseHtml(
      '<html><head><title>Just a moment...</title></head><body><script src="https://challenges.cloudflare.com/x.js"></script></body></html>',
    );
    expect(result).toMatchObject({ error: { reason: 'blocked' }, ok: false });
  });

  it('reports a Cloudflare challenge known only by its text as blocked', async () => {
    const result = await parseHtml(
      '<html><head><title>example.org</title></head><body><h1>example.org</h1><p>Checking if the site connection is secure</p><noscript>Enable JavaScript and cookies to continue</noscript></body></html>',
    );
    expect(result).toMatchObject({
      error: { message: expect.stringContaining('Cloudflare challenge'), reason: 'blocked' },
      ok: false,
    });
  });

  it('reports the page Cloudflare serves a session it limits as blocked', async () => {
    const result = await parseHtml(
      '<!DOCTYPE html><html><head><title>Attention Required | Cloudflare</title></head><body><p>We have received a high number of requests from this session. This page will reload automatically in 4 seconds.</p></body></html>',
    );
    expect(result).toEqual({
      error: {
        message: 'The page is a Cloudflare block page, not the document',
        reason: 'blocked',
      },
      ok: false,
    });
  });

  it('reports a CDN access-denied page as blocked', async () => {
    const result = await parseHtml(
      '<HTML><HEAD><TITLE>Access Denied</TITLE></HEAD><BODY><H1>Access Denied</H1>Reference #18.1 https://errors.edgesuite.net/18.1</BODY></HTML>',
    );
    expect(result).toMatchObject({
      error: { message: expect.stringContaining('access-denied'), reason: 'blocked' },
      ok: false,
    });
  });

  it('reports a Radware captcha as blocked', async () => {
    const result = await parseHtml(
      '<head><title>Radware Bot Manager Captcha</title><script>(function(){})(window,document,"script","https://cdn.perfdrive.com/aperture/aperture.js")</script></head><body><div id="captcha"></div></body>',
    );
    expect(result).toMatchObject({
      error: { message: expect.stringContaining('Radware'), reason: 'blocked' },
      ok: false,
    });
  });

  it('reports a meta-refresh redirect stub with its target', async () => {
    const result = await parseHtml(
      '<html><head><meta http-equiv="refresh" content="2; url=\'/retrieve/article?id=1&amp;key=2\'"><title>Redirecting</title></head><body></body></html>',
    );
    expect(result).toMatchObject({
      error: {
        message: expect.stringContaining('/retrieve/article?id=1&key=2'),
        reason: 'blocked',
      },
      ok: false,
    });
  });

  it('never treats a page with citation metadata as an interstitial', async () => {
    const document = await parse(
      page(
        `<h2>Introduction</h2><p>${PROSE}</p><script src="https://challenges.cloudflare.com/turnstile.js"></script>`,
      ),
    );
    expect(document.body[0]?.title).toBe('Introduction');
  });

  describe('error pages (#64)', () => {
    const nginx = (status: string) =>
      `<html><head><title>${status}</title></head><body><center><h1>${status}</h1></center><hr><center>nginx</center></body></html>`;
    const apache404 =
      '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML 2.0//EN">\n<html><head>\n<title>404 Not Found</title>\n</head><body>\n<h1>Not Found</h1>\n<p>The requested URL was not found on this server.</p>\n</body></html>';
    const outcome = async (html: string) => {
      const result = await parseHtml(html);
      return result.ok ? `ok: ${result.document.metadata.title}` : result.error;
    };

    it('fails arXiv’s page for a paper with no HTML as empty, as parseLatexml does', async () => {
      expect(
        await outcome(`<!DOCTYPE html><html lang="en"><head><title> | arXiv e-print repository</title></head>
          <body><header><a href="/">arXiv</a></header><main><h1>No HTML for '2508.18163v1'</h1>
          <p>HTML is not available for the source.</p></main></body></html>`),
      ).toEqual({
        message: 'The page reports that no HTML conversion of the paper is available',
        reason: 'empty',
      });
    });

    it.each([
      ['an ID it has no paper under', "<h1>No document for '2512.99999'</h1>"],
      [
        'a withdrawn version',
        '<h1>This version of 2610.10459v2 has been withdrawn and is unavailable</h1>',
      ],
    ])('fails arXiv’s page for %s as empty', async (_name, heading) => {
      expect(
        await outcome(`<!DOCTYPE html><html lang="en"><head><title> | arXiv e-print repository</title></head>
          <body><header><a href="/">arXiv</a></header><main>${heading}</main></body></html>`),
      ).toEqual({
        message: 'The page reports that arXiv has no such paper or version',
        reason: 'empty',
      });
    });

    it.each([
      ['an nginx 502', nginx('502 Bad Gateway'), '502'],
      ['an nginx 503', nginx('503 Service Temporarily Unavailable'), '503'],
      ['an Apache 404, its code in the title alone', apache404, '404'],
      [
        'a status line split by inline markup (#87)',
        '<html><head><title>Error</title></head><body><h1><span>404</span> Not Found</h1></body></html>',
        '404',
      ],
      [
        'a status line set in bold under a title of its own',
        '<html><head><title>Oops</title></head><body><h1><b>503</b> Service Unavailable</h1></body></html>',
        '503',
      ],
      [
        'an IIS 404 (#87)',
        '<html><head><title>404 - File or directory not found.</title></head><body><div id="header"><h1>Server Error</h1></div><h2>404 - File or directory not found.</h2></body></html>',
        '404',
      ],
      ['an IIS 500', nginx('500 - Internal server error.'), '500'],
      ['an IIS 403', nginx('403 - Forbidden: Access is denied.'), '403'],
      ['a status line with a no-break space', nginx('404&nbsp;Not Found'), '404'],
      ['a status line closed by a period', nginx('404 Not Found.'), '404'],
      ['a Tomcat 404', nginx('HTTP Status 404 – Not Found'), '404'],
      [
        'a Jetty 404',
        '<html><head><title>Error 404 Not Found</title></head><body><h2>HTTP ERROR 404 Not Found</h2></body></html>',
        '404',
      ],
    ])('reports %s as blocked', async (_name, html, code) => {
      expect(await outcome(html)).toEqual({
        message: `The page is an HTTP ${code} error page, not the document`,
        reason: 'blocked',
      });
    });

    it('reports an error phrase with no code, and a sign-in form, as blocked', async () => {
      const outage =
        '<html><head><title>Nature</title></head><body><h1>Service Unavailable</h1><p>Error details: 503 Backend is unhealthy</p></body></html>';
      expect(await outcome(outage)).toEqual({
        message: 'The page is a server error page, not the document',
        reason: 'blocked',
      });
      const signIn = (field: string) =>
        `<html><head><title>Login | Journal of Tests</title></head><body><h1>\n Login </h1><form><input ${field}></form><p>${PROSE}</p></body></html>`;
      expect(await outcome(signIn('name="password" type="password"'))).toEqual({
        message: 'The page is a sign-in page, not the document',
        reason: 'blocked',
      });
      for (const html of [
        signIn('type="text"'),
        page(`<h2>Bad Gateway</h2><p>${PROSE}</p>`),
        `<html><body><h1>Conflict</h1><p>${PROSE}</p></body></html>`,
      ])
        expect((await parseHtml(html)).ok).toBe(true);
    });

    it('reads an article under a sign-in box when a tag names it (#130)', async () => {
      const boxed = (tag: string) =>
        `<html><head>${tag}</head><body><div><h1>Sign in</h1><input type="password"></div><article><h1>Pruning</h1><h2>Abstract</h2><p>${PROSE}</p></article></body></html>`;
      for (const name of ['citation_title', 'DC.title', 'bepress_citation_title'])
        expect(await outcome(boxed(`<meta name="${name}" content="Pruning">`))).toBe('ok: Pruning');
      // A site can write the tag on every page: then it names the sign-in page itself.
      for (const tag of [
        '',
        '<meta name="DC.title" content="Sign in | Journal of Tests">',
        '<meta name="DC.title" content="Journal of Tests - Log in">',
        '<title>Sign in | Journal of Tests</title><meta name="DC.title" content="Journal of Tests">',
        '<meta name="DC.title" content="">',
        '<meta name="DC.title.alternative" content="Pruning">',
      ])
        expect(await outcome(boxed(tag))).toEqual({
          message: 'The page is a sign-in page, not the document',
          reason: 'blocked',
        });
    });

    it('takes any `citation_title` for a paper’s, and no `DC.title` on an error page', () => {
      const guarded = (title: string) =>
        `<html><head><meta name="citation_title" content="${title}"><script src="https://challenges.cloudflare.com/a.js"></script></head><body><h1>A paper</h1></body></html>`;
      for (const title of ['Growth of <i>E. coli</i>', '<i>E. coli</i>', 'Login habits', ''])
        expect(standInFailure(guarded(title)), title).toBeUndefined();
      const missing = (title: string) =>
        `<html><head><meta name="DC.title" content="${title}"></head><body><h1>404 Not Found</h1></body></html>`;
      for (const title of ['404 Not Found | Journal of Tests', 'Journal of Tests: 404 Not Found'])
        expect(standInFailure(missing(title)), title).toMatchObject({ reason: 'blocked' });
    });

    it('reads a page as a paper when its error-like title is not a status line alone', async () => {
      const prose = `<p>${'We measure how often links cited in papers stop resolving over a decade. '.repeat(4)}</p>`;
      const titled = (title: string, extra = '') =>
        `<html><head>${extra}<title>${title}</title></head><body><article><h1>${title}</h1>${prose}</article></body></html>`;
      const linkRot = '404 Not Found: Link Rot in Scholarly References';
      expect(
        await outcome(titled(linkRot, `<meta name="citation_title" content="${linkRot}">`)),
      ).toBe(`ok: ${linkRot}`);
      expect(await outcome(titled(linkRot))).toBe(`ok: ${linkRot}`);
      expect(await outcome(titled('Not Found'))).toBe('ok: Not Found');
      // A heading that opens with a number is no status line unless a reason phrase follows.
      expect(await outcome(titled('500 Years of Printing'))).toBe('ok: 500 Years of Printing');
      expect(await outcome(titled('404 Maps of the Coast'))).toBe('ok: 404 Maps of the Coast');
      expect(await outcome(titled('404 Reasons Cells Fail'))).toBe('ok: 404 Reasons Cells Fail');
      // An IIS-style dash counts only before a sentence its period closes.
      expect(await outcome(titled('404 - A Study of Link Rot'))).toBe(
        'ok: 404 - A Study of Link Rot',
      );
      // Inline markup is read through, so a title of more than a status line stays a title.
      expect(
        await outcome(
          titled(linkRot).replace(`<h1>${linkRot}`, `<h1><span>404</span>${linkRot.slice(3)}`),
        ),
      ).toBe(`ok: ${linkRot}`);
      // A heading holding a block element is not read as a status line.
      expect(
        await outcome(
          '<html><head><title>Lab notes</title></head><body><h1><div>404</div> Not Found</h1><p>Our notes on the missing page.</p></body></html>',
        ),
      ).not.toMatchObject({ reason: 'blocked' });
      // The phrases arXiv uses count only in the title or a top heading.
      for (const elsewhere of ['<p>No HTML for us.</p>', '<h2>No HTML for us.</h2>'])
        expect(await outcome(titled('Our pipeline').replace('</h1>', `</h1>${elsewhere}`))).toBe(
          'ok: Our pipeline',
        );
      // A page with more text than a stand-in holds is a page of its own.
      expect(
        await outcome(nginx('404 Not Found').replace('<hr>', `<p>${'Words. '.repeat(500)}</p>`)),
      ).toBe('ok: 404 Not Found');
    });
  });
});

describe('front matter', () => {
  it('reads authors, affiliations, identifiers, venue, and date from citation tags', async () => {
    const document = await parse(page(`<h2>Introduction</h2><p>${PROSE}</p>`));
    expect(document.metadata).toMatchObject({
      affiliations: ['University of Somewhere'],
      authors: [
        {
          affiliations: [0],
          family: 'Doe',
          given: 'Jane',
          name: 'Jane Doe',
          orcid: '0000-0002-1825-0097',
        },
        { name: 'Richard Roe' },
      ],
      identifiers: { doi: '10.1234/abc.5' },
      language: 'en',
      published: { day: 12, month: 5, year: 2024 },
      title: 'A study of things',
      venue: { pages: '10–20', title: 'Journal of Tests', volume: '7' },
    });
    expect(document.format).toBe('html');
    expect(document.diagnostics.quality).toBe('partial');
  });

  it.each([
    ['A <em>special</em> title', 'A *special* title'],
    ['Energy <span class="mathjax-tex">\\(E=mc^2\\)</span> bound', 'Energy $E=mc^2$ bound'],
    ['p &lt; 0.05 and *star* [x](y)', 'p < 0.05 and \\*star\\* [x\\](y)'],
  ])('takes the <h1> %j as the title once, already inline Markdown', async (h1, title) => {
    const document = await parse(
      `<html><body><article><h1>${h1}</h1><h2>Results</h2><p>Body.</p></article></body></html>`,
    );
    expect(toMarkdown(document)).toMatch(new RegExp(`^# ${escapeRegExp(title)}\n`));
  });

  it('reads the <h1> fallback title as plain text without its markup', async () => {
    const document = await parse(
      '<html><body><article><h1>A <em>special</em> title</h1><h2>Results</h2><p>Body.</p></article></body></html>',
    );
    expect(toText(document)).toMatch(/^A special title\n/);
  });

  it.each([
    ['citation_title', '<h1>Other</h1>'],
    ['og:title', ''],
  ])('escapes a %s tag once', async (name, h1) => {
    const document = await parse(
      `<html><head><meta property="${name}" content="A *special* title"></head><body><article>${h1}<h2>Results</h2><p>Body.</p></article></body></html>`,
    );
    expect(toMarkdown(document)).toMatch(/^# A \\\*special\\\* title\n/);
  });

  it.each([
    ['an <a rel="license">', '', '<a href="https://example.org/by/4.0/" rel="license">CC BY</a>'],
    [
      'an <a rel="noopener license">',
      '',
      '<a rel="noopener License" href="https://example.org/by/4.0/">x</a>',
    ],
    [
      'an <area rel="license">',
      '',
      '<map><area rel="license" href="https://example.org/by/4.0/"></map>',
    ],
    [
      'the first absolute <a rel="license">',
      '',
      '<a rel="license" href="/terms">Terms</a><a rel="license" href="https://example.org/by/4.0/">CC BY</a>',
    ],
    [
      'a <link rel="license noopener">',
      '<link rel="license noopener" href="https://example.org/by/4.0/">',
      '',
    ],
    [
      'a <link rel="license"> ahead of an <a rel="license">',
      '<link rel="license" href="https://example.org/by/4.0/">',
      '<a rel="license" href="https://example.org/other/">CC BY</a>',
    ],
    [
      'a URL in dc.rights ahead of an <a rel="license">',
      '<meta name="dc.rights" content="https://example.org/by/4.0/">',
      '<a rel="license" href="https://example.org/other/">CC BY</a>',
    ],
  ])('reads the license from %s', async (_, head, body) => {
    const document = await parse(page(`<h2>Introduction</h2><p>${PROSE}${body}</p>`, head));
    expect(document.metadata.license).toEqual({ url: 'https://example.org/by/4.0/' });
  });

  it('keeps a copyright line out of the license', async () => {
    const document = await parse(
      page(
        `<h2>Introduction</h2><p>${PROSE}</p>`,
        '<meta name="dc.rights" content="© 2024 The Authors">',
      ),
    );
    expect(document.metadata.license).toBeUndefined();
  });

  describe('PMCID, PMID, and ORCID tags (#59)', () => {
    /** A page whose citation tags add `tags` after the standard ones. */
    const tagged = (tags: string) => parse(page(`<h2>Introduction</h2><p>${PROSE}</p>`, tags));
    const pmidPmcid = (pmid: string, pmcid: string) =>
      `<meta name="citation_pmid" content="${pmid}"><meta name="citation_pmcid" content="${pmcid}">`;
    const orcidOf = async (value: string) =>
      (
        await tagged(
          `<meta name="citation_author" content="Ann Lee"><meta name="citation_author_orcid" content="${value}">`,
        )
      ).metadata.authors?.[2]?.orcid;

    it('reads a PMID or PMC ID tag with or without a label, in any case', async () => {
      for (const [pmid, pmcid] of [
        ['21491125', 'PMC123456'],
        ['PMID: 21491125', 'pmc123456'],
        ['https://pubmed.ncbi.nlm.nih.gov/21491125/', 'PMCID: PMC123456'],
      ] as const) {
        const document = await tagged(pmidPmcid(pmid, pmcid));
        expect(document.metadata.identifiers).toEqual({
          doi: '10.1234/abc.5',
          pmcid: 'PMC123456',
          pmid: '21491125',
        });
        expect(toMarkdown(document)).toContain(
          'DOI: 10.1234/abc.5 · PMID: 21491125 · PMCID: PMC123456',
        );
      }
    });

    it('reads no PMID or PMC ID from a tag that holds none', async () => {
      const document = await tagged(pmidPmcid('n/a', 'pending'));
      expect(document.metadata.identifiers).toEqual({ doi: '10.1234/abc.5' });
    });

    it('reads the first PMID or PMC ID tag that holds one', async () => {
      const document = await tagged(
        pmidPmcid('n/a', 'pending') + pmidPmcid('21491125', 'PMC123456.1'),
      );
      expect(document.metadata.identifiers).toEqual({
        doi: '10.1234/abc.5',
        pmcid: 'PMC123456',
        pmid: '21491125',
      });
    });

    it('reads an ORCID iD tag whatever the case of its check character', async () => {
      expect(await orcidOf('0000-0002-1694-233X')).toBe('0000-0002-1694-233X');
      expect(await orcidOf('0000-0002-1694-233x')).toBe('0000-0002-1694-233X');
      expect(await orcidOf('https://orcid.org/0000-0002-1694-233x')).toBe('0000-0002-1694-233X');
      expect(await orcidOf('0000-0002-1694-233')).toBeUndefined();
    });

    it('reads a citation_reference PMID without its label', async () => {
      const document = await tagged(
        '<meta name="citation_reference" content="citation_title=A cited work;citation_pmid=PMID: 21491125">',
      );
      expect(document.references[0]?.pmid).toBe('21491125');
    });
  });

  describe('arXiv ID tags (#65)', () => {
    const arxivTags = (...values: string[]) =>
      parse(
        page(
          `<h2>Introduction</h2><p>${PROSE}</p>`,
          values.map((v) => `<meta name="citation_arxiv_id" content="${v}">`).join(''),
        ),
      );

    it('reads an arXiv ID tag without its label', async () => {
      const document = await arxivTags('arXiv:2401.12345v2');
      expect(document.metadata.identifiers).toEqual({
        arxiv: '2401.12345v2',
        doi: '10.1234/abc.5',
      });
    });

    it('reads an old-style ID without its subject class, and the ID an arxiv.org link names', async () => {
      const document = await arxivTags('math.GT/0309136');
      expect(document.metadata.identifiers?.arxiv).toBe('math/0309136');
      expect(toMarkdown(document)).toContain('DOI: 10.1234/abc.5 · arXiv: math/0309136');
      expect(
        (await arxivTags('https://arxiv.org/abs/2105.00001')).metadata.identifiers?.arxiv,
      ).toBe('2105.00001');
    });

    it('reads no arXiv ID from a tag that holds none, and takes a later one that does', async () => {
      expect((await arxivTags('n/a')).metadata.identifiers).toEqual({ doi: '10.1234/abc.5' });
      expect((await arxivTags('2105.00001v0')).metadata.identifiers?.arxiv).toBeUndefined();
      expect((await arxivTags('n/a', 'hep-th/9711200')).metadata.identifiers?.arxiv).toBe(
        'hep-th/9711200',
      );
    });
  });
});

describe('outline', () => {
  it('drops the byline, scopes the abstract to its container, and nests headings', async () => {
    const document = await parse(
      page(`
        <div class="abstract"><a id="abstract0"></a><h2>Abstract</h2><p>The abstract.</p></div>
        <div class="article-info"><p>Citation: Doe J (2024).</p></div>
        <h2>1. Introduction</h2><p>${PROSE}</p>
        <h3>1.1 Background</h3><p>Earlier work.</p>
        <h2>Methods</h2><p>How.</p>`),
    );
    expect(document.abstracts).toEqual([
      {
        kind: 'main',
        sections: [
          {
            blocks: [{ text: 'The abstract.', type: 'paragraph' }],
            id: 'abstract-1-1',
            kind: 'body',
            sections: [],
          },
        ],
      },
    ]);
    expect(
      document.body.map((s) => [s.label, s.title, s.sections.map((sub) => [sub.label, sub.title])]),
    ).toEqual([
      ['1', 'Introduction', [['1.1', 'Background']]],
      [undefined, 'Methods', []],
    ]);
    expect(JSON.stringify(document)).not.toContain('Jane Doe, Richard Roe');
  });

  it('numbers abstract parts the page gives no ID abstract-<n>-<m>', async () => {
    const headed = await parse(
      page(`<h2>Abstract</h2><p>Lead.</p><h3>Background</h3><p>Why.</p>
        <h2>Summary</h2><p>Lay.</p><h2>Introduction</h2><p>${PROSE}</p>`),
    );
    const tagged = await parse(
      page(
        `<h2>Introduction</h2><p>${PROSE}</p>`,
        '<meta name="citation_abstract" content="From the tags.">',
      ),
    );
    expect(headed.abstracts.map((abstract) => abstract.sections.map((s) => s.id))).toEqual([
      ['abstract-1-1', 'abstract-1-2'],
      ['abstract-2-1'],
    ]);
    expect(tagged.abstracts[0]?.sections.map((s) => s.id)).toEqual(['abstract-1-1']);
  });

  it('keeps the page’s own section IDs out of the IDs toSections generates', async () => {
    const document = await parse(
      page(`<h2>Abstract</h2><p>Summary.</p><h2 id="abstract-1">Introduction</h2><p>${PROSE}</p>
        <h2 id="floats">Methods</h2><p>How.</p><h2 id="references">Results</h2><p>Found.</p>`),
    );
    const ids = toSections(document).map((section) => section.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(document.body.map((section) => section.id)).not.toContain('abstract-1');
    const abstract = toMarkdown(document, { sections: ['abstract-1'] });
    expect(abstract).toContain('Summary.');
    expect(abstract).not.toContain('Enough prose');
  });

  it('classifies back matter and keeps only back matter after the reference list', async () => {
    const document = await parse(
      page(`
        <h2>Abstract</h2><p>Summary.</p>
        <h2>Introduction</h2><p>${PROSE}</p>
        <h2>Acknowledgements</h2><p>Thanks.</p>
        <h2>References</h2><ol><li>Roe R. A cited work. J Tests. 2020.</li></ol>
        <h2>Ethics declarations</h2><p>None.</p>
        <h2>Rights and permissions</h2><p>Open access.</p>
        <h2>Comments</h2><p>Nice paper!</p>`),
    );
    expect(document.body.map((s) => s.title)).toEqual(['Introduction']);
    expect(document.back.map((s) => [s.title, s.kind])).toEqual([
      ['Acknowledgements', 'acknowledgments'],
      ['Ethics declarations', 'declarations'],
    ]);
  });

  it('files Copernicus’s closing statements as back matter', async () => {
    const document = await parse(
      page(`<h2>Introduction</h2><p>${PROSE}</p><h2>Disclaimer</h2><p>Neutral.</p>
        <h2>Financial support</h2><p>A grant.</p><h2>Review statement</h2><p>Edited by J. Roe.</p>`),
    );
    expect(document.body.map((s) => s.title)).toEqual(['Introduction']);
    expect(document.back.map((s) => [s.title, s.kind])).toEqual([
      ['Disclaimer', 'notes'],
      ['Financial support', 'declarations'],
      ['Review statement', 'notes'],
    ]);
  });

  it('leaves out a note’s arrow back to where the text cites it', async () => {
    const document = await parse(
      page(`<h2>Introduction</h2><p id="ref-1">${PROSE}</p><h2>Footnotes</h2>
        <ul><li id="fn-1"><p><a class="rev-xref" href="#ref-1">↵</a>* Co-first authors, <a href="#ref-1">see above</a></p></li></ul>`),
    );
    expect(blocks(document.back)).toEqual([
      {
        items: [[{ text: '\\* Co-first authors, see above', type: 'paragraph' }]],
        ordered: false,
        type: 'list',
      },
    ]);
  });

  it('keeps the article sections a page sets beside its reference list, after it', async () => {
    const section = (heading: string, text: string, name = 'section') =>
      `<div class="${name}"><h2>${heading}</h2>${text}</div>`;
    const document = await parse(
      page(`<div class="fulltext-view">
        ${section('Abstract', '<p>Summary.</p>', 'section abstract')}
        ${section('Main', `<p>${PROSE}</p>`)}
        ${section('References', '<ol><li>1. Roe R. A cited work. 2020.</li></ol>', 'section ref-list')}
        ${section('Methods', `<p>${PROSE}</p><h3>Study sites</h3><p>${PROSE}</p>`)}
        ${section('Figure legends', `<p>${PROSE}</p>`)}
        ${section('Tables', '<div class="table"><table><tr><td>4</td></tr></table></div>')}
        ${section('Acknowledgements', '<p>Thanks.</p>')}
        ${section('Article metrics', '<p>12 views</p>')}
      </div>
      <div class="pane"><h2>Subject Area</h2><p>${PROSE}</p></div>
      <div class="pane"><h2>Figures</h2><p>${PROSE}</p></div>`),
    );
    expect(document.body.map((s) => [s.title, s.sections.map((sub) => sub.title)])).toEqual([
      ['Main', []],
      ['Methods', ['Study sites']],
      ['Figure legends', []],
      ['Tables', []],
    ]);
    expect(document.back.map((s) => s.title)).toEqual(['Acknowledgements']);
    expect(document.references).toHaveLength(1);
  });

  it('sets structured-abstract parts directly under the abstract, headed or bold-labelled', async () => {
    const headed = await parse(
      page(`<section><h2>Abstract</h2><div class="content"><h3>Background</h3><p>Why.</p>
        <h3>Conclusion</h3><p>So.</p></div></section><h2>Introduction</h2><p>${PROSE}</p>`),
    );
    // Cambridge sets each part as a block led by a bold label, with no heading.
    const labelled = await parse(
      page(`<div class="abstract"><h2>Abstract</h2><div class="abstract-content">
        <div class="sec"><span class="bold">Background</span><p>Why.</p></div>
        <div class="sec"><span class="bold">Conclusion</span><p>So.</p></div></div></div>
        <h2>Introduction</h2><p>${PROSE}</p>`),
    );
    for (const document of [headed, labelled]) {
      expect(document.abstracts[0]?.sections.map((s) => [s.title, s.blocks])).toEqual([
        ['Background', [{ text: 'Why.', type: 'paragraph' }]],
        ['Conclusion', [{ text: 'So.', type: 'paragraph' }]],
      ]);
    }
  });

  it('spends no section ID or warning on bold-labelled parts beside an unlabelled one (#54)', async () => {
    const formula = '<span class="inline-formula"><img src="https://example.org/f1.gif"></span>';
    const document = await parse(
      page(`<h2>Abstract</h2><div class="abstract-content">
        <div><b>Background</b><p>Why. ${formula}</p></div>
        <div><b>Methods</b><p>How.</p></div>
        <div><p>So.</p></div></div>
        <h2>Introduction</h2><p>${PROSE}</p><h2>Discussion</h2><p>Talk.</p>`),
    );
    expect(document.abstracts[0]?.sections.map((s) => [s.id, s.title])).toEqual([
      ['abstract-1-1', undefined],
    ]);
    expect(document.body.map((s) => s.id)).toEqual(['s2', 's3']);
    const warnings = document.diagnostics.warnings.filter((w) => w.code === 'math-without-tex');
    expect(warnings).toHaveLength(1);
  });

  it('skips page furniture inside the article region', async () => {
    const document = await parse(
      page(`
        <h2>Introduction</h2><p>${PROSE}</p>
        <div class="c-article-metrics-bar"><p>1234 accesses</p></div>
        <section class="related-articles"><h3>Similar articles</h3><p>Another paper.</p></section>
        <div class="share-buttons"><button>Share</button></div>`),
    );
    expect(JSON.stringify(document)).not.toMatch(/accesses|Another paper|Share/);
  });

  it('reads sections headed by a <div class="h1"> in a wrapper of its own, with content hidden on a phone alone', async () => {
    const section = (id: string, title: string, content: string) =>
      `<div id="${id}" class="sec"><div class="header-element"><span><div class="h1">${title}</div></span></div><div class="${id}-content show-no-js hide-on-mobile-soft">${content}</div></div>`;
    const document = await parse(
      page(`${section('abstract', 'Abstract', '<p>Summary.</p>')}
        <div class="sec"><p>Received: 9 April 2023.</p></div>
        ${section('section1', '1 Introduction', `<p>${PROSE}</p>`)}
        ${section('section2', '2 Methods', `<div class="sec"><h2>2.1 Sites</h2><p>${PROSE}</p></div><p class="hide-on-desktop">Tap to expand.</p>`)}
        ${section('section3', 'References', '<p class="ref">Roe R. A cited work. J Tests. 2020.</p>')}`),
    );
    expect(document.abstracts.map((a) => toText({ ...document, abstracts: [a] }))).toHaveLength(1);
    expect(blocks(document.abstracts[0]?.sections ?? [])).toEqual([
      { text: 'Summary.', type: 'paragraph' },
    ]);
    expect(
      document.body.map((s) => [s.id, s.label, s.title, s.sections.map((sub) => sub.title)]),
    ).toEqual([
      ['section1', '1', 'Introduction', []],
      ['section2', '2', 'Methods', ['Sites']],
    ]);
    expect(toText(document)).not.toContain('Tap to expand');
    expect(document.references).toHaveLength(1);
  });

  it.each([
    ['a tag between <head> and <body>', '<html><head>#</head><link rel="stylesheet"><body>', true],
    ['no <body> tag', '<html><head>#</head>', false],
    ['no <html>, <head>, or <body> tag', '<!doctype html>#', false],
    ['text before <html>', '\ufeff<div></div><html><head>#</head><body>', true],
  ])('reads a page with %s', async (_, opening, closed) => {
    const head = '<meta charset="utf-8"><title>Site name</title>';
    const document = await parse(
      `${opening.replaceAll('#', head)}<h1>A study</h1><p>Jane Doe</p><h2>Methods</h2><p>${PROSE}</p>${closed ? '</body></html>' : ''}`,
    );
    expect(document.metadata.title).toBe('A study');
    expect(document.body.map((s) => [s.title, s.blocks.length])).toEqual([['Methods', 1]]);
    expect(toMarkdown(document)).not.toContain('Site name');
  });

  it('reads a class of many words in time linear in its length', async () => {
    for (const word of ['hide-on-', 'references-1-'])
      await expectLinear(
        (n) =>
          page(
            `<h2>Notes</h2><p>${PROSE}</p><div class="${word.repeat(n)}mobile">A note in a box.</div>`,
          ),
        (html) => parseHtml(html),
        { from: 625, to: 40_000 },
      );
  });

  it('reads a short label styled as a heading as text', async () => {
    const document = await parse(
      page(
        `<h2>Introduction</h2><p>${PROSE}</p><p class="h5">Keywords</p><p>lattices</p><div class="h5"><p>${PROSE}</p></div>`,
      ),
    );
    expect(document.body.map((s) => [s.title, s.sections.length])).toEqual([['Introduction', 0]]);
  });

  it('skips a back-to-top link by its whole words, not by letters inside other words', async () => {
    const document = await parse(
      page(`
        <h2>Introduction</h2><p>${PROSE}</p>
        <div class="pane-highwire-back-to-top"><a href="#top">Back to top</a></div>
        <p id="backToTop"><a href="#top">Return up</a></p>
        <div class="feedback-to-topics"><p>Reader feedback shaped these topics.</p></div>`),
    );
    const text = JSON.stringify(document);
    expect(text).not.toMatch(/Back to top|Return up/);
    expect(text).toContain('Reader feedback shaped these topics.');
  });
});

describe('landing pages', () => {
  const landing = (title: string) => `<html><head>
    <meta name="citation_title" content="A Study  of Things"></head><body><main>
    <h4>Paper 2023/1234</h4>${title}<p>Jane Doe and Richard Roe</p>
    <h5>Abstract</h5><p>${PROSE}</p>
    <h5>Metadata</h5><dl><dt>Category</dt><dd>Foundations</dd><dt>Keywords</dt><dd>lattices</dd></dl>
    <h5>BibTeX</h5><pre>@misc{doe2023, title = {A Study of Things}}</pre>
    </main></body></html>`;

  it.each([
    ['an <h3>', '<h3>A study of things</h3>'],
    ['an <h1>', '<h1>A study of things</h1>'],
  ])('reads a landing page titled in %s as an abstract with no body', async (_, title) => {
    const document = await parse(landing(title));
    expect(document.abstracts.map((abstract) => abstract.kind)).toEqual(['main']);
    expect([document.body, document.back]).toEqual([[], []]);
    const { warnings } = document.diagnostics;
    expect(warnings.map((warning) => warning.code)).not.toContain('no-abstract');
    expect(warnings.find((warning) => warning.code === 'no-body')?.message).toBe(
      'The page has an abstract but no article text: a landing page',
    );
  });

  it('takes the first outline <h1> as the title over a heading the title tag names', async () => {
    const document = await parse(
      `<html><head><meta name="citation_title" content="A study of things"></head><body><main><h3>A study of things</h3><p>${PROSE}</p><h1>Other</h1><h2>Methods</h2><p>How.</p></main></body></html>`,
    );
    expect(document.body.map((section) => section.title)).toEqual(['Methods']);
  });

  it('keeps every heading as a section on a page with neither a title tag nor an <h1>', async () => {
    const document = await parse(
      `<html><body><main><h3>A study of things</h3><p>${PROSE}</p><h3>Methods</h3><p>How.</p></main></body></html>`,
    );
    expect(document.body.map((section) => section.title)).toEqual(['A study of things', 'Methods']);
  });

  /** The article page of Open Journal Systems' default theme: `main` and `details` are its two columns. */
  const ojs = (main: string, { details = '', meta = '' } = {}) => `<html lang="es"><head>
    <meta name="citation_title" content="A study of things">${meta}</head>
    <body class="pkp_page_article pkp_op_view"><div class="pkp_structure_page">
    <div class="pkp_structure_content has_sidebar"><div class="pkp_structure_main" role="main">
    <article class="obj_article_details"><h1 class="page_title">A study of things</h1><div class="row">
      <div class="main_entry">${main}</div>
      <div class="entry_details">${details}</div>
    </div></article></div>
    <div class="pkp_structure_sidebar left" role="complementary"><p>${PROSE}</p></div></div>
    <div class="pkp_structure_footer_wrapper" role="contentinfo"><div><p>${PROSE}</p></div></div>
    </div></body></html>`;

  it('reads the article beside a sidebar and above a footer that hold more prose than it does', async () => {
    const document = await parse(
      ojs('<section class="item abstract"><h2 class="label">Abstract</h2><p>Short.</p></section>'),
    );
    expect(blocks(document.abstracts[0]?.sections ?? [])).toEqual([
      { text: 'Short.', type: 'paragraph' },
    ]);
  });

  const RECORD = {
    before: `<section class="item authors"><h2 class="pkp_screen_reader">Autores/as</h2><ul class="authors"><li><span class="name">Jane Doe</span> Universidad de Algún Lugar</li></ul></section>
      <section class="item doi"><h2 class="label">DOI:</h2><span class="value"><a href="https://doi.org/10.1234/abc.5">https://doi.org/10.1234/abc.5</a></span></section>
      <section class="item keywords"><h2 class="label">Palabras clave:</h2><span class="value">suelo, bacterias</span></section>`,
    details: `<div class="item galleys"><h2 class="pkp_screen_reader">Descargas</h2><ul class="value galleys_links"><li><a href="/download/1">PDF</a></li></ul></div>
      <div class="item published"><section class="sub_item"><h2 class="label">Publicado</h2><div class="value">2022-09-19</div></section></div>
      <div class="item citation"><section class="sub_item citation_display"><h2 class="label">Cómo citar</h2><div class="value"><div class="csl-entry">Doe, J. (2022). A study of things. <i>Journal of Tests</i>.</div></div></section></div>
      <div class="item issue"><section class="sub_item"><h2 class="label">Número</h2><div class="value"><a href="/issue/1">Vol. 32</a>, 2022</div></section><section class="sub_item"><h2 class="label">Sección</h2><div class="value">Artículos</div></section></div>
      <div class="item copyright"><h2 class="label">Licencia</h2><p>Las autoras y los autores conservan sus derechos y ceden a la revista el derecho de primera publicación, con el trabajo registrado bajo una licencia que permite compartirlo.</p></div>`,
  };
  const codes = (document: ScholarlyDocument) =>
    document.diagnostics.warnings.map((warning) => warning.code);

  it('reads the parts of a page’s record, in whatever language they are headed, as no body', async () => {
    const abstract =
      '<section class="item abstract"><h2 class="label">Resumen</h2><p>Un resumen.</p></section>';
    const document = await parse(ojs(RECORD.before + abstract, { details: RECORD.details }));
    expect(document.abstracts.map((a) => [a.kind, a.title, blocks(a.sections)])).toEqual([
      ['main', 'Resumen', [{ text: 'Un resumen.', type: 'paragraph' }]],
    ]);
    expect([document.body, document.back]).toEqual([[], []]);
    expect(codes(document)).toContain('no-body');

    const obituary = await parse(ojs(RECORD.before, { details: RECORD.details }));
    expect([obituary.abstracts, obituary.body, obituary.back]).toEqual([[], [], []]);
    expect(codes(obituary)).toEqual(expect.arrayContaining(['no-abstract', 'no-body']));
  });

  it('reads the abstract and references a theme sets under the hidden heading of its author list', async () => {
    const document = await parse(
      ojs(`${RECORD.before.split('<section class="item doi">')[0]}
        <section class="item abstract"><h3 class="label">Resumen</h3><p>Un resumen.</p></section>
        <section class="item references"><h3 class="label">Citas</h3><div class="value"><p>Roe R. 2020. A cited work. J Tests.</p></div></section>`),
    );
    expect(document.abstracts.map((a) => a.title)).toEqual(['Resumen']);
    expect(document.body).toEqual([]);
    expect(document.references.map((r) => r.text)).toEqual(['Roe R. 2020. A cited work. J Tests.']);
  });

  it.each([
    [
      'boxes of other themes',
      `<div class="article-details-block article-details-abstract"><h2>Résumé</h2><p>Un résumé.</p></div>
       <div class="article-details-block article-details-license"><p>Sous licence.</p></div>
       <section class="article-citation mb-5"><div class="p-4"><div class="card-header"><h4>Comment citer</h4></div><div class="card-body">Doe J. 2022.</div></div></section>
       <div id="articlesBySameAuthorList"><h3>Autres textes</h3><ul><li>Jane Doe, <a href="/2">Another study</a></li></ul></div>`,
      'Résumé',
    ],
    [
      'an abstract titled in a language of its own, in a box with no name',
      '<div class="col"><h3>dr Jane Doe</h3></div><div class="col"><h3>Abstrakt</h3><p>Un résumé.</p></div>',
      'Abstrakt',
    ],
    [
      'an abstract titled in no language known, in a box named for it',
      '<div class="full abstract"><h2>Тезисы статьи</h2><p>Un résumé.</p></div>',
      'Тезисы статьи',
    ],
  ])('reads %s', async (_, main, title) => {
    const document = await parse(ojs(main));
    expect(document.abstracts.map((a) => [a.kind, a.title, blocks(a.sections)])).toEqual([
      ['main', title, [{ text: 'Un résumé.', type: 'paragraph' }]],
    ]);
    expect(document.body).toEqual([]);
    expect(codes(document)).toContain('no-body');
  });

  it('keeps an article’s sections in boxes with the names a record’s parts have', async () => {
    const document = await parse(
      ojs(`<section class="item abstract"><h2>Abstract</h2><p>Short.</p></section>
        <section class="item keywords"><h2>Keywords</h2><p>soil</p></section><p>${PROSE}</p>
        <section class="issue"><h2>The issue</h2><p>${PROSE}</p></section>
        <section id="authors"><h2>Author contributions</h2><p>JD wrote it.</p></section>
        <section class="fulltext"><h2>Methods</h2><p>${PROSE}</p><h3 id="citation">Citation counts</h3><p>${PROSE}</p></section>`),
    );
    expect(document.body.map((s) => [s.title, s.sections.map((sub) => sub.title)])).toEqual([
      [undefined, []],
      ['The issue', []],
      ['Methods', ['Citation counts']],
    ]);
    expect(document.back.map((s) => s.title)).toEqual(['Author contributions']);
  });

  it('keeps an article in a wrapper whose classes end in the name of a record’s part', async () => {
    // WordPress writes a post's tags and categories as classes of the box around it.
    for (const name of ['post hentry tag-copyright', 'post category-citation', 'layout--with-doi'])
      for (const [title, inner] of [
        ['<h1>A study of things</h1>', ''],
        ['', '<h1>A study of things</h1>'],
      ]) {
        const document = await parse(
          `<html><body><main>${title}<article class="${name}">${inner}<div class="entry-content">
            <h2>Introduction</h2><p>${PROSE}</p><h2>Methods</h2><p>${PROSE}</p></div></article></main></body></html>`,
        );
        expect(document.body.map((section) => section.title)).toEqual(['Introduction', 'Methods']);
      }
  });

  it.each([
    ['data-citation', 'Data citation'],
    ['the-role-of-authors', 'The role of authors'],
    ['choosing-a-license', 'Choosing a license¶'],
    ['copyright', 'Copyright of model output'],
    ['how-llms-invent-references-1', '3. How LLMs invent references'],
    ['writing-an-abstract', 'Writing an abstract'],
  ])('reads a section with the ID %s, made from its own title, as text', async (id, title) => {
    const section = (name: string, heading: string) =>
      `<section id="${name}"><h2>${heading}</h2><p>${PROSE}</p><ul><li>${PROSE}</li></ul></section>`;
    const document = await parse(
      page(
        `${section('introduction', 'Introduction')}${section(id, title)}${section('discussion', 'Discussion')}`,
      ),
    );
    expect(document.body.map((s) => s.id)).toEqual(['introduction', id, 'discussion']);
    expect(document.abstracts).toEqual([]);
    expect(document.references).toEqual([]);
  });

  it('reads a box by an ID its title repeats when that is the whole name', async () => {
    const document = await parse(
      page(`<section id="abstract"><h2>Abstract in brief</h2><p>Short.</p></section>
        <section id="introduction"><h2>Introduction</h2><p>${PROSE}</p></section>
        <section id="references"><h2>References and further reading</h2><ol><li>Roe R. A cited work. 2020.</li></ol></section>
        <section id="funding"><h2>Funding</h2><p>None.</p></section>
        <section id="authors"><h2>Authors</h2><p>Jane Doe</p></section>`),
    );
    expect(document.abstracts.map((a) => a.title)).toEqual(['Abstract in brief']);
    expect(document.references).toHaveLength(1);
    expect(document.body.map((s) => s.title)).toEqual(['Introduction']);
    expect(document.back.map((s) => s.title)).toEqual(['Funding']);
  });

  it('counts a <div class="h1"> as a heading of the box around it', async () => {
    const section = (title: string) => `<div class="h1">${title}</div><p>${PROSE}</p>`;
    const document = await parse(
      page(`<div class="copyright">${section('Methods')}${section('Results')}</div>`),
    );
    expect(document.body.map((s) => s.title)).toEqual(['Methods', 'Results']);
  });

  it('reads the name of a box once, however many sections are in it', async () => {
    await expectLinear(
      (n) => page(`<div id="${'box-'.repeat(n)}x">${'<h2>x</h2><p>y</p>'.repeat(n)}</div>`),
      (html) => parseHtml(html),
      { from: 250, to: 4_000 },
    );
  });

  it('reads the abstracts a page’s tags declare in other languages, the article’s own as the main one', async () => {
    const tag = (language: string, text: string) =>
      `<meta name="DC.Description" xml:lang="${language}" content="${text}">`;
    const meta = `<meta name="citation_language" content="fr">${tag('en', 'We ask what soil holds.')}${tag('es', 'Preguntamos qué hay en el suelo.')}${tag('fr', 'Nous demandons ce que le sol contient.')}`;
    const abstract =
      '<section class="item abstract"><h2>Resumen</h2><p>Preguntamos <i>qué</i> hay en el suelo.</p></section>';
    const document = await parse(ojs(abstract, { meta }));
    const read = (d: ScholarlyDocument) =>
      d.abstracts.map((a) => [a.kind, a.language, a.title, toText({ ...d, abstracts: [a] })]);
    expect(read(document).map((row) => row.slice(0, 3))).toEqual([
      ['main', 'fr', undefined],
      ['translated', 'es', 'Resumen'],
      ['translated', 'en', undefined],
    ]);
    expect(blocks(document.abstracts.flatMap((a) => a.sections))).toEqual([
      { text: 'Nous demandons ce que le sol contient.', type: 'paragraph' },
      { text: 'Preguntamos *qué* hay en el suelo.', type: 'paragraph' },
      { text: 'We ask what soil holds.', type: 'paragraph' },
    ]);
    expect(new Set(document.abstracts.flatMap((a) => a.sections.map((s) => s.id))).size).toBe(3);

    // One text under two languages is one abstract, and a tag that rewords the page's own adds none.
    const repeated = await parse(
      ojs(abstract, {
        meta: `${tag('en', 'Preguntamos qué hay en el suelo.')}${tag('es', 'Preguntamos qué hay en el suelo.')}${tag('es', 'Otro resumen.')}`,
      }),
    );
    expect(repeated.abstracts.map((a) => a.kind)).toEqual(['main']);
    const reworded = await parse(ojs(abstract, { meta: tag('en', 'Soil, briefly.') }));
    expect(reworded.abstracts.map((a) => [a.kind, a.title])).toEqual([['main', 'Resumen']]);

    // A tag that declares no language is taken to be in the article's, so one in that language adds none.
    const undeclared = await parse(
      ojs('', {
        meta: `<meta name="citation_abstract" content="Soil holds water.">${tag('en', 'We ask what soil holds.')}${tag('es', 'Preguntamos qué hay en el suelo.')}`,
      }),
    );
    expect(undeclared.abstracts.map((a) => [a.kind, a.language])).toEqual([
      ['main', undefined],
      ['translated', 'es'],
    ]);
  });

  it('reads an article’s closing translation as an abstract, and its closing summary as text', async () => {
    const translated = await parse(
      page(`<h2>Abstract</h2><p>Short.</p><h2>Introduction</h2><p>${PROSE}</p>
        <h2>Resumen</h2><p>Un resumen.</p>`),
    );
    expect(translated.abstracts.map((a) => [a.kind, a.title])).toEqual([
      ['main', undefined],
      ['translated', 'Resumen'],
    ]);
    expect(translated.body.map((s) => s.title)).toEqual(['Introduction']);

    // Where no heading names the article's own abstract, the text ahead of the translation is still the article.
    const article = `<h2>Introduction</h2><p>${PROSE}</p><h2>Methods</h2><p>${PROSE}</p>`;
    const list = '<h2>References</h2><ol><li>Roe R. A cited work. 2020.</li></ol>';
    const closing = '<h2>Résumé</h2><p>Un résumé.</p>';
    const alone = await parse(page(`${article}${closing}`));
    expect(alone.abstracts.map((a) => a.title)).toEqual(['Résumé']);
    expect(alone.body.map((s) => s.title)).toEqual(['Introduction', 'Methods']);
    const listed = await parse(page(`${article}${list}${closing}`));
    expect(listed.body.map((s) => s.title)).toEqual(['Introduction', 'Methods']);
    expect(listed.references).toHaveLength(1);

    for (const title of ['Summary', 'Zusammenfassung', 'Key points']) {
      const summed = await parse(
        page(`<h2>Introduction</h2><p>${PROSE}</p><h2>${title}</h2><p>In all, it holds.</p>`),
      );
      expect(summed.abstracts).toEqual([]);
      expect(summed.body.map((s) => s.title)).toEqual(['Introduction', title]);
    }
  });

  it('reads a Digital Commons cover page: its prefixed tags, the title under the journal’s name, and no body', async () => {
    const document = await parse(`<html><head>
      <meta name="bepress_citation_title" content="A study of things">
      <meta name="bepress_citation_author" content="Doe, Jane">
      <meta name="bepress_citation_journal_title" content="Journal of Tests">
      <meta name="bepress_is_article_cover_page" content="1"></head><body>
      <div id="header"><h1><a href="/">Journal of Tests</a></h1></div><div id="alpha">
      <div id="title" class="element"><h1><a href="/1.pdf">A study of things</a></h1></div>
      <div id="abstract" class="element"><h2>Abstract</h2><p>Short.</p></div>
      <div id="volnum" class="element"><h2>VolNum</h2><p>19</p></div></div></body></html>`);
    expect(document.metadata).toMatchObject({
      authors: [{ name: 'Jane Doe' }],
      title: 'A study of things',
      venue: { title: 'Journal of Tests' },
    });
    expect(blocks(document.abstracts[0]?.sections ?? [])).toEqual([
      { text: 'Short.', type: 'paragraph' },
    ]);
    expect(document.body).toEqual([]);
    expect(codes(document)).toContain('no-body');
  });

  it.each([
    [
      'HTML with a label',
      '&lt;p&gt;&lt;strong&gt;Abstract.&lt;/strong&gt; Soil holds H&lt;sub&gt;2&lt;/sub&gt;O.&lt;/p&gt;&lt;p&gt;More.&lt;/p&gt;',
      ['Soil holds H_2O.', 'More.'],
    ],
    [
      'HTML with a heading',
      '&lt;h3&gt;Abstract&lt;/h3&gt; &lt;p&gt;Soil holds water.&lt;/p&gt;',
      ['Soil holds water.'],
    ],
    ['text escaped twice', 'Doe &amp;amp; Roe ask.', ['Doe & Roe ask.']],
    [
      'text with a bare sign',
      'Abstract algebra where a &lt; b &amp; c.',
      ['Abstract algebra where a < b & c.'],
    ],
  ])('reads a tag’s abstract holding %s', async (_, content, paragraphs) => {
    const document = await parse(
      `<html><head><meta name="citation_title" content="T"><meta name="citation_abstract" content="${content}"></head><body><h1>T</h1></body></html>`,
    );
    expect(blocks(document.abstracts[0]?.sections ?? [])).toEqual(
      paragraphs.map((text) => ({ text, type: 'paragraph' })),
    );
  });

  it('reads a preformatted abstract as the paragraphs it sets', async () => {
    const document = await parse(
      page(
        '<section class="abstract"><h2>Abstract</h2><pre>Soil holds\nwater.\n\nSo *it* does.</pre></section>',
      ),
    );
    expect(blocks(document.abstracts[0]?.sections ?? [])).toEqual([
      { text: 'Soil holds water.', type: 'paragraph' },
      { text: 'So \\*it\\* does.', type: 'paragraph' },
    ]);
  });

  it('reads an article region inside a box named for the sidebar it has or lacks', async () => {
    for (const name of ['has_sidebar', 'no-sidebar', 'with-sidebar'])
      expect(
        (
          await parse(
            `<html><body><div class="${name}"><h1>T</h1><h2>Methods</h2><p>${PROSE}</p></div><div class="sidebar"><h2>News</h2><p>Aside.</p></div></body></html>`,
          )
        ).body.map((section) => section.title),
      ).toEqual(['Methods']);
  });
});

describe('the run between the title and the first section', () => {
  const INTRO =
    'Antibiotic resistance spreads through soil bacteria faster than models predict, and the reasons remain unclear. Here we ask whether plasmid transfer rates explain the gap.';
  const RESULTS = '<h2>Results</h2><p>Results paragraph.</p>';
  const audit = (run: string, rest = RESULTS) =>
    `<html><body><article><h1>Audit paper</h1>${run}${rest}</article></body></html>`;
  const codes = (document: ScholarlyDocument) =>
    document.diagnostics.warnings.map((warning) => warning.code);

  it('keeps an introduction without a heading on a page with no abstract, and drops the byline', async () => {
    const document = await parse(
      audit(`<p class="byline">Jane Doe, Richard Roe</p><p>${INTRO}</p>`),
    );
    expect(toMarkdown(document)).toBe(
      `# Audit paper\n\n${INTRO}\n\n## Results\n\nResults paragraph.\n`,
    );
  });

  it('keeps the introduction as the whole body when the page has no section', async () => {
    const document = await parse(audit(`<p>Jane Doe</p><p>${INTRO}</p>`, ''));
    expect(document.body).toEqual([
      { blocks: [{ text: INTRO, type: 'paragraph' }], id: 's0', kind: 'body', sections: [] },
    ]);
    expect(codes(document)).not.toContain('no-body');
  });

  it('keeps what follows the introduction, link lists left out', async () => {
    const document = await parse(
      audit(`<p>${INTRO}</p><p><a href="/pdf">Download PDF</a></p><ul><li>A point.</li></ul>`),
    );
    expect(document.body[0]?.blocks).toEqual([
      { text: INTRO, type: 'paragraph' },
      { items: [[{ text: 'A point.', type: 'paragraph' }]], ordered: false, type: 'list' },
    ]);
  });

  it.each([
    [
      'a long affiliation line',
      '<p>Department of Physics, University of Somewhere, Some City, Some Country; Department of Chemistry, Other University, Other City; School of Biology, Third University, Canada.</p>',
    ],
    [
      'a statement opened by a front-matter label',
      '<p>Copyright: © 2024 Doe et al. This is an open access article distributed under the terms of the license, which permits unrestricted use, distribution, and reproduction in any medium.</p>',
    ],
    ['a three-word paragraph', '<p>Introduction without heading.</p>'],
    [
      'a paragraph of 19 words',
      '<p>Antibiotic resistance spreads through soil bacteria faster than models predict, and the reasons for that still remain quite unclear.</p>',
    ],
    [
      'a paragraph that ends without a stop',
      '<p>Antibiotic resistance spreads through soil bacteria faster than models predict, and the reasons remain unclear; here we ask whether plasmid transfer rates explain the gap</p>',
    ],
  ])('drops %s', async (_, run) => {
    const document = await parse(audit(run));
    expect(document.body.map((section) => section.title)).toEqual(['Results']);
  });

  it.each([
    ['a citation marker', `${INTRO.slice(0, -1)}.<sup><a href="#r1">1</a></sup>`],
    ['a closing quote', `${INTRO.slice(0, -5)}“gap.”`],
    ['a question mark in brackets', `${INTRO.slice(0, -1)} (do they?)`],
    ['a colon', `${INTRO.slice(0, -1)}:`],
  ])('reads a paragraph ending in %s as prose', async (_, paragraph) => {
    const document = await parse(audit(`<p>${paragraph}</p>`));
    expect(document.body.map((section) => section.title)).toEqual([undefined, 'Results']);
  });

  it.each([
    ['before the title', `<p>${INTRO}</p><h1>Audit paper</h1>`],
    [
      'before the title, inside its container',
      `<div class="head"><p>${INTRO}</p><h1>Audit paper</h1><p>Jane Doe</p></div>`,
    ],
  ])('never keeps prose set %s', async (_, head) => {
    const document = await parse(`<html><body><article>${head}${RESULTS}</article></body></html>`);
    expect(document.metadata.title).toBe('Audit paper');
    expect(document.body.map((section) => section.title)).toEqual(['Results']);
  });

  it('keeps prose after the title inside the title’s container', async () => {
    const document = await parse(
      `<html><body><article><div class="head"><h1>Audit paper</h1><p>Jane Doe</p><p>${INTRO}</p></div>${RESULTS}</article></body></html>`,
    );
    expect(document.body.map((section) => [section.title, section.blocks[0]])).toEqual([
      [undefined, { text: INTRO, type: 'paragraph' }],
      ['Results', { text: 'Results paragraph.', type: 'paragraph' }],
    ]);
  });

  it.each([
    ['<div class="abstract">', `<div class="abstract"><p>${INTRO}</p></div>`],
    ['<blockquote class="abstract">', `<blockquote class="abstract mathjax">${INTRO}</blockquote>`],
    ['an abstract id', `<section id="articleAbstract"><p>${INTRO}</p></section>`],
  ])('drops the run of a landing page whose abstract is a headingless %s', async (_, run) => {
    const document = await parse(audit(`<p>Jane Doe</p>${run}`, ''));
    expect(document.body).toEqual([]);
    expect(codes(document)).toContain('no-body');
  });

  it('looks through the run for an abstract in time linear in its size', async () => {
    await expectLinear(
      (n) => audit(`<p>${INTRO}</p>${'<div class="a-b"><span id="c-d">w</span></div>'.repeat(n)}`),
      parse,
      { from: 500, to: 8_000 },
    );
  });
});

describe('inline text', () => {
  it('reads in-page citation links as bracketed markers, hiding screen-reader text', async () => {
    const document = await parse(
      page(`<h2>Introduction</h2><p>${PROSE}Known<sup><a href="/articles/1#ref-CR1"><span class="sr-only">Reference Roe</span>1</a></sup> and
        shown<sup><a href="#ref-CR2">2</a>,<a href="#ref-CR3">3</a></sup>. Water is H<sub>2</sub>O.</p>
        <ol class="refs"><li id="ref-CR1">One cited work, long enough to count.</li><li id="ref-CR2">Two cited work, long enough.</li><li id="ref-CR3">Three cited work, long enough.</li></ol>`),
    );
    const [paragraph] = document.body[0]?.blocks ?? [];
    expect(paragraph).toMatchObject({
      text: expect.stringContaining('Known[1] and shown[2,3]. Water is H_2O.'),
    });
  });

  const SQUARE = '<msup><mi>x</mi><mn>2</mn></msup>';
  it.each([
    ['a <math> with no TeX', `<math>${SQUARE}</math>`, 'Value $x^2$ is measured.'],
    [
      'a math/mml script with no TeX',
      `<script type="math/mml"><math xmlns="http://www.w3.org/1998/Math/MathML">${SQUARE}</math></script>`,
      'Value $x^2$ is measured.',
    ],
    [
      'a <math> with a TeX annotation and alttext',
      `<math alttext="y^2"><semantics>${SQUARE}<annotation encoding="application/x-tex">z^2</annotation></semantics></math>`,
      'Value $z^2$ is measured.',
    ],
    ['a <math> with alttext', `<math alttext="y^2">${SQUARE}</math>`, 'Value $y^2$ is measured.'],
    [
      'a <math> that linearizes to nothing',
      '<math><mphantom><mi>x</mi></mphantom></math>',
      'Value x is measured.',
    ],
    [
      'a math/mml script declaring a DOCTYPE',
      `<script type="math/mml"><!DOCTYPE math [<!ENTITY e "x">]><math><mi>&amp;e;</mi></math></script>`,
      'Value is measured.',
    ],
    [
      'a math/mml script that is not well-formed',
      '<script type="math/mml"><math><msup><mi>x</mi></math></script>',
      'Value is measured.',
    ],
  ])('reads %s', async (_, math, text) => {
    const document = await parse(
      page(`<h2>Methods</h2><p>${PROSE}</p><p>Value ${math} is measured.</p>`),
    );
    expect(blocks(document.body).at(-1)).toEqual({ text, type: 'paragraph' });
  });

  it('linearizes a display <math> with no TeX', async () => {
    const document = await parse(
      page(
        `<h2>Methods</h2><p>${PROSE}</p><math display="block"><mfrac><mi>a</mi><mi>b</mi></mfrac></math>`,
      ),
    );
    expect(blocks(document.body).at(-1)).toEqual({ tex: '\\frac{a}{b}', type: 'formula' });
  });

  it('reads a <math> with no TeX nested 100,000 rows deep', async () => {
    const deep = `<math>${'<mrow>'.repeat(100_000)}<mi>x</mi>${'</mrow>'.repeat(100_000)}</math>`;
    const document = await parse(
      page(`<h2>Methods</h2><p>${PROSE}</p><p>Value ${deep} is measured.</p>`),
    );
    expect(blocks(document.body).at(-1)).toEqual({
      text: 'Value $x$ is measured.',
      type: 'paragraph',
    });
  });

  it('turns MathJax source into math', async () => {
    const document = await parse(
      page(`<h2>Methods</h2><p>${PROSE}The loss <span class="mathjax-tex">\\(L = x^2\\)</span> is small.</p>
        <div class="c-article-equation"><div class="c-article-equation__content"><span class="mathjax-tex">$$E = mc^2$$</span></div><div class="c-article-equation__number">(1)</div></div>`),
    );
    const found = blocks(document.body);
    expect(found[0]).toMatchObject({
      text: expect.stringContaining('The loss $L = x^2$ is small.'),
    });
    expect(found[1]).toEqual({ label: '1', tex: 'E = mc^2', type: 'formula' });
  });

  it('keeps an image-only formula as its image, marked in the sentence and reported', async () => {
    // PLOS sets every formula as an image: display ones in <span class="equation"> with
    // the number in <span class="note">, inline ones in <span class="inline-formula">.
    const document = await parse(
      page(
        `<h2>Methods</h2><p>${PROSE}The total is <span class="equation">` +
          '<img src="file?id=e001" class="inline-graphic"><span class="note">(1)</span></span>' +
          ' where <span class="inline-formula"><img src="file?id=e002" class="inline-graphic">' +
          '</span> is the rate.</p>',
      ),
    );
    expect(blocks(document.body).slice(1)).toEqual([
      {
        href: 'https://example.org/articles/file?id=e001',
        label: '1',
        type: 'formula',
      },
      {
        text: 'where ![formula](https://example.org/articles/file?id=e002) is the rate.',
        type: 'paragraph',
      },
    ]);
    expect(document.diagnostics.warnings.filter((w) => w.code === 'math-without-tex')).toHaveLength(
      2,
    );
  });

  it('reads the address of a formula image the page loads lazily, over its placeholder and copy', async () => {
    const lazy = (name: string) =>
      `<span class="highwire-responsive-lazyload"><img src="data:image/gif;base64,R0lGODlh" class="lazyload" data-src="${name}"><noscript><img src="${name}"></noscript></span>`;
    const document = await parse(
      page(`<h2>Methods</h2><p>${PROSE}The total is <span class="disp-formula" id="e1">${lazy('/embed/graphic-3.gif')}</span>
        where <span class="inline-formula">${lazy('/embed/inline-1.gif')}</span> is the rate.</p>`),
    );
    expect(blocks(document.body).slice(1)).toEqual([
      { href: 'https://example.org/embed/graphic-3.gif', id: 'e1', type: 'formula' },
      {
        text: 'where ![formula](https://example.org/embed/inline-1.gif) is the rate.',
        type: 'paragraph',
      },
    ]);
    expect(
      document.diagnostics.warnings
        .filter((w) => w.code === 'math-without-tex')
        .map((w) => /\((.*)\)$/.exec(w.message)?.[1]),
    ).toEqual([
      'https://example.org/embed/graphic-3.gif',
      'https://example.org/embed/inline-1.gif',
    ]);
  });
});

describe('text split across spans', () => {
  const span = (parts: string[]) => parts.map((part) => `<span>${part}</span>`).join('');

  /** Every field a publisher page writes inline Markdown into, each holding `split`. */
  async function fields(split: string): Promise<string[]> {
    const document = await parse(
      `<html><body><article><h1>T ${split}</h1>
      <h2>H ${split}</h2><p>${PROSE}</p><p>P ${split}</p>
      <figure><img src="a.png"><figcaption>C ${split}</figcaption></figure>
      <table><tr><td>D ${split}</td></tr></table>
      <h2>References</h2><ol><li id="r1">R ${split} in a cited work.</li></ol>
      </article></body></html>`,
    );
    const [section] = document.body;
    const [, paragraph, figure, table] = section?.blocks ?? [];
    return [
      document.metadata.title ?? '',
      section?.title ?? '',
      paragraph?.type === 'paragraph' ? paragraph.text : '',
      figure?.type === 'figure' ? (figure.caption ?? '') : '',
      table?.type === 'table' ? (table.rows[0]?.[0] ?? '') : '',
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
      `P ${written}`,
      `C ${written}`,
      `D ${written}`,
      `R ${written} in a cited work.`,
    ]);
  });
});

describe('figures and tables', () => {
  it('reads a figure container whole: label, bold title, description, image, no link lists', async () => {
    const document = await parse(
      page(`<h2>Results</h2><p>${PROSE}</p>
        <div class="c-article-section__figure" id="figure-1"><figure>
          <figcaption><b>Fig. 1: Overview of the method.</b></figcaption>
          <picture><img src="//cdn.example.org/fig1.png" alt="Fig. 1: Overview of the method."></picture>
          <div class="figure-link"><a href="/articles/1/figures/1">Full size image</a></div>
          <div class="c-article-section__figure-description"><p>Panels show things.</p></div>
        </figure></div>`),
    );
    expect(blocks(document.body)[1]).toEqual({
      caption: '**Overview of the method.** Panels show things.',
      href: 'https://cdn.example.org/fig1.png',
      id: 'figure-1',
      label: 'Fig. 1',
      type: 'figure',
    });
  });

  it('keeps every image of a figure published as several, once each, without its caption’s formulas', async () => {
    const lazy = (name: string) =>
      `<img src="data:image/gif;base64,R0lGODlh" data-src="/${name}"><noscript><img src="/${name}"></noscript>`;
    const document = await parse(
      page(`<h2>Results</h2><p>${PROSE}</p><div id="F20" class="fig pos-float">
        <div>${lazy('g-23.gif')}</div><div>${lazy('g-24.gif')}</div><div>${lazy('g-24.gif')}</div>
        <div class="fig-caption"><span class="fig-label">Fig. S16</span><p>Levels of
          <span class="inline-formula"><img src="/i-1.gif"></span> over time.</p></div></div>`),
    );
    expect(blocks(document.body)[1]).toMatchObject({
      href: 'https://example.org/g-23.gif',
      hrefs: ['https://example.org/g-23.gif', 'https://example.org/g-24.gif'],
      type: 'figure',
    });
  });

  it('reads a figure that holds captioned figures as itself and each of them', async () => {
    const panel = (name: string, caption = `(${name}) Panel ${name}.`) =>
      `<figure id="p${name}"><img src="${name}.png"><figcaption>${caption}</figcaption></figure>`;
    const figures = async (html: string) =>
      blocks((await parse(page(`<h2>Results</h2><p>${PROSE}</p>${html}`))).body).slice(1);
    const read = (name: string) => ({
      caption: `(${name}) Panel ${name}.`,
      href: `https://example.org/articles/${name}.png`,
      id: `p${name}`,
      type: 'figure',
    });

    const main = '<figcaption>Figure 1. Main caption.</figcaption>';
    expect(
      await figures(`<figure id="f1"><div>${panel('a')}${panel('b')}</div>${main}</figure>`),
    ).toEqual([
      { caption: 'Main caption.', id: 'f1', label: 'Figure 1', type: 'figure' },
      read('a'),
      read('b'),
    ]);
    // A picture belongs to the innermost caption around it, through a figure that has none.
    expect(
      await figures(
        `<figure id="f1"><figure><img src="own.png"></figure>${panel('a')}${main}</figure>`,
      ),
    ).toEqual([
      {
        caption: 'Main caption.',
        href: 'https://example.org/articles/own.png',
        id: 'f1',
        label: 'Figure 1',
        type: 'figure',
      },
      read('a'),
    ]);
    // A figure with neither caption nor picture of its own only sets its panels side by side.
    expect(await figures(`<figure id="f1">${panel('a')}${panel('b')}</figure>`)).toEqual([
      read('a'),
      read('b'),
    ]);
    // An ID around a figure is that figure's, not each panel's.
    const unnamed = panel('a').replace(' id="pa"', '');
    const { id: _, ...withoutId } = read('a');
    expect(await figures(`<div id="f1"><figure>${unnamed}${main}</figure></div>`)).toEqual([
      expect.objectContaining({ label: 'Figure 1' }),
      withoutId,
    ]);
    expect(await figures(`<figure id="f1">${unnamed}${main}</figure>`)).toEqual([
      expect.objectContaining({ id: 'f1' }),
      withoutId,
    ]);
    expect(await figures(`<div id="f1">${unnamed}</div>`)).toEqual([{ ...withoutId, id: 'f1' }]);
  });

  it('reads figures nested in figures in time linear in how many there are', async () => {
    await expectLinear(
      (n) =>
        page(
          `<h2>Results</h2><p>${PROSE}</p>${'<figure><figcaption>A</figcaption>'.repeat(200)}${'<figure><img src="a.png"><figcaption>b</figcaption></figure>'.repeat(n)}${'</figure>'.repeat(200)}`,
        ),
      (html) => parseHtml(html),
      { from: 500, to: 8_000 },
    );
  });

  it('takes a table caption from its description and notes from its foot, wherever they sit', async () => {
    const document = await parse(
      page(`<h2>Results</h2><p>${PROSE}</p>
        <div class="ArticleTable" id="T1"><div class="ArticleTable__header"><p class="ArticleTable__title">Table 1</p></div>
          <div class="ArticleTable__content"><table><thead><tr><th>Dose</th><th>Effect</th></tr></thead>
          <tbody><tr><td>1</td><td>None</td></tr></tbody></table></div>
          <div class="ArticleTable__description"><p>Doses and effects.</p></div>
          <div class="ArticleTable__foot"><p>*Measured at day 3.</p></div></div>`),
    );
    expect(blocks(document.body)[1]).toEqual({
      caption: 'Doses and effects.',
      footnotes: ['\\*Measured at day 3.'],
      headerRows: 1,
      id: 'T1',
      label: 'Table 1',
      rows: [
        ['Dose', 'Effect'],
        ['1', 'None'],
      ],
      type: 'table',
    });
  });

  it('treats an in-text link to a table as text, not a table', async () => {
    const document = await parse(
      page(`<h2>Results</h2><p>${PROSE}As <a class="xref table" href="#T1">Table 1</a> shows.</p>`),
    );
    expect(blocks(document.body).map((b) => b.type)).toEqual(['paragraph']);
  });
});

describe('table row groups (#46)', () => {
  /** The rows and header row count of the one table on a page whose results hold `table`. */
  async function readTable(table: string) {
    const document = await parse(page(`<h2>Results</h2><p>${PROSE}</p>${table}`));
    const found = blocks(document.body).filter((block) => block.type === 'table');
    expect(found).toHaveLength(1);
    const [block] = found;
    return block?.type === 'table' ? { headerRows: block.headerRows, rows: block.rows } : {};
  }

  it('carries a rowspan through its own group, a run of bare rows, and a row with no cells', async () => {
    expect(
      await readTable(
        '<table><thead><tr><th>H1</th><th>H2</th></tr></thead><tbody>' +
          '<tr><td rowspan="3">A</td><td>B</td></tr><tr></tr><tr><td>C</td></tr></tbody></table>',
      ),
    ).toEqual({
      headerRows: 1,
      rows: [
        ['H1', 'H2'],
        ['A', 'B'],
        ['A', 'C'],
      ],
    });
    expect(
      (
        await readTable(
          '<table><tr><td rowspan="5">A</td><td>B</td></tr><tr><td>C</td></tr></table>',
        )
      ).rows,
    ).toEqual([
      ['A', 'B'],
      ['A', 'C'],
    ]);
  });

  it('ends a head rowspan at the end of the head', async () => {
    expect(
      await readTable(
        '<table><thead><tr><th rowspan="2">Group</th><th>Mean</th></tr></thead><tbody>' +
          '<tr><td>Control</td><td>1.2</td></tr><tr><td>Treated</td><td>3.4</td></tr></tbody></table>',
      ),
    ).toEqual({
      headerRows: 1,
      rows: [
        ['Group', 'Mean'],
        ['Control', '1.2'],
        ['Treated', '3.4'],
      ],
    });
  });

  it('ends rowspan="3" and rowspan="0" at the end of their group', async () => {
    const twoBodies = (span: string) =>
      `<table><tbody><tr><td rowspan="${span}">A</td><td>B</td></tr><tr><td>C</td></tr></tbody>` +
      '<tbody><tr><td>D</td><td>E</td></tr></tbody></table>';
    for (const span of ['3', '0']) {
      expect((await readTable(twoBodies(span))).rows).toEqual([
        ['A', 'B'],
        ['A', 'C'],
        ['D', 'E'],
      ]);
    }
    // A run of bare rows is a group of its own.
    expect(
      (
        await readTable(
          '<table><tr><td rowspan="0">A</td><td>B</td></tr><tr><td>C</td></tr>' +
            '<tbody><tr><td>D</td><td>E</td></tr></tbody></table>',
        )
      ).rows,
    ).toEqual([
      ['A', 'B'],
      ['A', 'C'],
      ['D', 'E'],
    ]);
  });

  it('keeps colspan="0" one column wide', async () => {
    expect(
      (
        await readTable(
          '<table><tr><td colspan="0">A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table>',
        )
      ).rows,
    ).toEqual([
      ['A', 'B'],
      ['C', 'D'],
    ]);
  });

  it('puts the rows of every tfoot after every body row, a tfoot already last included (#81)', async () => {
    const table = (...groups: string[]) => `<table>${groups.join('')}</table>`;
    const head = '<thead><tr><th>H1</th><th>H2</th></tr></thead>';
    const body = (text: string) => `<tbody><tr><td>${text}1</td><td>${text}2</td></tr></tbody>`;
    const foot = (text: string) => `<tfoot><tr><td>${text}1</td><td>${text}2</td></tr></tfoot>`;
    expect(await readTable(table(head, body('B'), foot('F')))).toEqual({
      headerRows: 1,
      rows: [
        ['H1', 'H2'],
        ['B1', 'B2'],
        ['F1', 'F2'],
      ],
    });
    expect(await readTable(table(head, foot('F'), body('B'), body('C')))).toEqual({
      headerRows: 1,
      rows: [
        ['H1', 'H2'],
        ['B1', 'B2'],
        ['C1', 'C2'],
        ['F1', 'F2'],
      ],
    });
    // Two footers keep their order after the body.
    expect((await readTable(table(foot('F'), body('B'), foot('G')))).rows).toEqual([
      ['B1', 'B2'],
      ['F1', 'F2'],
      ['G1', 'G2'],
    ]);
  });
});

describe('references', () => {
  it('keeps each entry’s label and text, strips lookup links, and mines them for identifiers', async () => {
    const document = await parse(
      page(`<h2>Introduction</h2><p>${PROSE}</p><h2>References</h2><ol class="references">
        <li id="ref1"><span class="label">1.</span><cite>Roe R. A cited work. J Tests. 2020;1:2.</cite>
          [<a href="https://doi.org/10.1000%2Fxyz">DOI</a>] [<a href="https://pubmed.ncbi.nlm.nih.gov/12345678/">PubMed</a>] [<a href="https://scholar.google.com/x">Google Scholar</a>]</li>
        <li id="ref2"><span class="order">2. </span>Doe J. Another work. 2021. <ul class="reflinks"><li><a href="#">View Article</a></li><li><a href="https://scholar.google.com/y">Google Scholar</a></li></ul></li>
      </ol>`),
    );
    expect(document.references).toEqual([
      {
        doi: '10.1000/xyz',
        id: 'ref1',
        label: '1',
        pmid: '12345678',
        text: 'Roe R. A cited work. J Tests. 2020;1:2.',
      },
      { id: 'ref2', label: '2', text: 'Doe J. Another work. 2021.' },
    ]);
  });

  it('spaces name and source fields the stylesheet separates, never doubling the page’s own', async () => {
    const document = await parse(
      page(`<h2>Introduction</h2><p>${PROSE}</p><div class="refs"><h2>References</h2>
        <div class="ref" id="r1"><span class="string-name"><span class="surname">Chesney</span>, <span class="given-names">E</span></span>, <span class="string-name"><span class="surname">Fazel</span>, <span class="given-names">S</span></span>. A meta-review. World Psychiatry 2014.</div>
        <div class="ref" id="r2"><span class="References__name"><!--[--><span class="References__surname">Wu</span><span class="References__givenNames">F.</span></span><!--]--><span class="ReferencesList_etal">et al</span>. (2023). A study. <i class="References__source">Mol. Plant</i><!--[-->16<!--]-->, 849–864.</div>
      </div><div id="figures-tab" class="figures tab-pane"><img src="f1.jpg"><p>Figure 1 A flow diagram of the trial.</p></div>`),
    );
    expect(document.references.map((r) => r.text)).toEqual([
      'Chesney, E, Fazel, S. A meta-review. World Psychiatry 2014.',
      'Wu F., et al. (2023). A study. *Mol. Plant* 16, 849–864.',
    ]);
  });

  it('reads every reference list the page prints, each entry once', async () => {
    const list = (id: string, heading: string, ...entries: string[]) =>
      `<div class="section ref-list" id="${id}">${heading}<ol>${entries.map((entry) => `<li>${entry}</li>`).join('')}</ol></div>`;
    const document = await parse(
      page(`<div class="section"><h2>Introduction</h2><p>${PROSE}</p></div>
        ${list('l1', '<h2>References</h2>', '1. Roe R. A cited work. 2020.', '2. Doe J. Another work. 2021.')}
        ${list('l2', '<h2>Methods References</h2>', '3. Poe E. A methods work. 2019.')}
        ${list('l3', '<h2>Works cited in the protocol</h2>', '4. Moe M. A protocol work. 2018.')}
        ${list('l4', '<h2>References</h2>', '1. Roe R. A cited work. 2020.', '2. Doe J. Another work. 2021.')}`),
    );
    expect(document.references.map((r) => [r.label, r.text])).toEqual([
      ['1', 'Roe R. A cited work. 2020.'],
      ['2', 'Doe J. Another work. 2021.'],
      ['3', 'Poe E. A methods work. 2019.'],
      ['4', 'Moe M. A protocol work. 2018.'],
    ]);
    expect(document.body.map((s) => s.title)).toEqual(['Introduction']);
  });

  it('reads a reference list set under a lower heading of another', async () => {
    const document = await parse(
      page(`<h2>Introduction</h2><p>${PROSE}</p>
        <h2>References</h2><ol><li>1. Roe R. A cited work. 2020.</li><li>2. Doe J. Another work. 2021.</li></ol>
        <h3>Supplementary references</h3><ol><li>3. Poe E. A supplement work. 2019.</li></ol>`),
    );
    expect(document.references.map((r) => r.label)).toEqual(['1', '2', '3']);
  });

  describe('lists with no heading, or set inside a body section (#102)', () => {
    /** What the page's references, body sections, and body text read as, for a page whose sections are `main`. */
    const read = async (main: string) => {
      const document = await parse(page(`<h2>Introduction</h2><p>${PROSE}</p>${main}`));
      return {
        body: document.body.map((s) => [s.title, s.sections.map((sub) => sub.title)]),
        labels: document.references.map((r) => r.label),
        references: document.references,
        text: toText({ ...document, references: [] }),
      };
    };
    const ENTRIES = ['Roe R. A cited work. J Tests. 2020.', 'Doe J. Another work. J Tests. 2021.'];
    const items = ENTRIES.map((entry) => `<li>${entry}</li>`).join('');

    it('reads both lists of a Highwire page in page order, labels and identifiers kept, and none in the body', async () => {
      const { body, references, text } = await read(`
        <div class="section"><h2>Methods</h2><p>How it was done.</p>
          <div class="section ref-list"><h3>Methods references</h3><ol><li>3. Poe E. A methods work. 2019. <a href="/lookup/external-ref?access_num=31774959&amp;link_type=MED">PubMed</a></li></ol></div>
          <p>The methods go on.</p>
        </div>
        <div class="section ref-list"><ol><li>4. Moe M. A protocol work. 2018. <a href="/lookup/external-ref?access_num=10.1000/link.4&amp;link_type=DOI">CrossRef</a></li></ol></div>
        <div class="section"><h2>Figure legends</h2><p>What the figures show.</p></div>
        <div class="pane"><h2>Subject Area</h2><p>Biology.</p></div>`);
      expect(references).toEqual([
        { label: '3', pmid: '31774959', text: 'Poe E. A methods work. 2019.' },
        { doi: '10.1000/link.4', label: '4', text: 'Moe M. A protocol work. 2018.' },
      ]);
      expect(body).toEqual([
        ['Introduction', []],
        ['Methods', []],
        ['Figure legends', []],
      ]);
      expect(text).toContain('The methods go on.');
      expect(text).not.toMatch(/Poe E|Moe M|Methods references/);
    });

    it.each([
      ['PLOS', `<ol class="references">${items}</ol>`],
      ['Springer Nature', `<ol class="c-article-references">${items}</ol>`],
      ['Frontiers', `<ul class="References">${items}</ul>`],
      ['F1000', `<div class="section ref-list"><ul>${items}</ul></div>`],
      [
        'Cambridge',
        `<div class="circle-list" id="references-list">${ENTRIES.map((entry, i) => `<div class="circle-list__item" id="ref${i}">${entry}</div>`).join('')}</div>`,
      ],
      [
        'Copernicus',
        `<div id="section12" class="ref-list sec">${ENTRIES.map((entry) => `<p class="ref">${entry}</p>`).join('')}</div>`,
      ],
      ['a DPUB-ARIA role', `<div role="doc-bibliography"><ol>${items}</ol></div>`],
    ])('knows a list with no heading by the name %s gives it', async (_, list) => {
      const { references, text } = await read(`<h2>Discussion</h2><p>What it means.</p>${list}`);
      expect(references.map((r) => r.text)).toEqual(ENTRIES);
      expect(text).toContain('What it means.');
      expect(text).not.toContain('Roe R.');
    });

    it('knows a list under a heading in another language by the name its box or the list has', async () => {
      const boxed = await read(
        `<section class="item references"><h2 class="label">Citas</h2><div class="value">${ENTRIES.map((entry) => `<p>${entry}</p>`).join('')}</div></section>`,
      );
      const bare = await read(`<h2>Literatur</h2><div><ol class="references">${items}</ol></div>`);
      for (const { body, references } of [boxed, bare]) {
        expect(references.map((r) => r.text)).toEqual(ENTRIES);
        expect(body).toEqual([['Introduction', []]]);
      }
    });

    it('reads a reference list titled as one inside a body section, and keeps the text after it', async () => {
      const { body, references, text } = await read(
        `<h2>Protocol</h2><p>First steps.</p><h3>References</h3><ol>${items}</ol><p>Last steps.</p><h3>Notes on dosing</h3><p>Doses.</p><h2>Discussion</h2><p>What it means.</p>`,
      );
      expect(references.map((r) => r.text)).toEqual(ENTRIES);
      expect(body).toEqual([
        ['Introduction', []],
        ['Protocol', ['Notes on dosing']],
        ['Discussion', []],
      ]);
      expect(text).toContain('Last steps.');
    });

    it('reads every list a marked box holds', async () => {
      const { labels } = await read(
        '<div class="references"><h2>Works consulted</h2><p>Primary</p><ol><li>1. Roe R. A diary, kept 1901.</li></ol><h3>Secondary</h3><ol><li>1. Doe J. On diaries. 2001.</li><li>2. Poe E. On more diaries. 2002.</li></ol></div>',
      );
      expect(labels).toEqual(['1', '1', '2']);
    });

    it('keeps the sections between two lists of a page with no section boxes', async () => {
      const { body, references } = await read(
        `<ol class="references"><li>${ENTRIES[0]}</li></ol><h2>Commentary</h2><p>A reply.</p><ol class="references"><li>${ENTRIES[1]}</li></ol><h2>Subject areas</h2><p>Biology.</p>`,
      );
      expect(references.map((r) => r.text)).toEqual(ENTRIES);
      expect(body.map(([title]) => title)).toEqual(['Introduction', 'Commentary']);
    });

    it('drops what follows a list with no heading met in a subsection, as after a headed one', async () => {
      const { body, references } = await read(
        `<h2>Discussion</h2><p>Meaning.</p><h3>Limits</h3><p>Few.</p><ol class="references">${items}</ol><h2>Subject areas</h2><p>Biology.</p><h2>Funding</h2><p>None.</p>`,
      );
      expect(references).toHaveLength(2);
      expect(body).toEqual([
        ['Introduction', []],
        ['Discussion', ['Limits']],
      ]);
    });

    it('keeps the numbered notes set after the list, each under its number, as footnotes', async () => {
      const document = await parse(
        page(`<h2>Introdução</h2><p>${PROSE}</p>
          <div class="articleSection"><h2>Referências</h2><ul class="refList">${items}</ul></div>
          <div><h2>Notas</h2><div><h2><sup><strong>1</strong></sup></h2><div>O termo é <i>recente</i>.</div></div>
          <div><h2><sup><strong>2</strong></sup></h2><div>Ver o prólogo.</div></div></div>
          <h2>Mais lidos</h2><p>Outro artigo.</p>`),
      );
      expect(document.footnotes).toEqual([
        { label: '1', text: 'O termo é *recente*.' },
        { label: '2', text: 'Ver o prólogo.' },
      ]);
      expect(document.body.map((s) => s.title)).toEqual(['Introdução']);
    });

    it('reads a numbered note whole, and no counter as one', async () => {
      const { footnotes } = await parse(
        page(`<h2>Introdução</h2><p>${PROSE}</p><h2>Referências</h2><ul class="refList">${items}</ul>
          <h2>1</h2><p>O termo é recente.</p><h3>Fontes</h3><p>Ver o prólogo.</p>
          <div class="citation"><h2>2</h2><span>Citations</span></div><h2>140</h2><span>Views</span>
          <h2>2</h2><p>Outra nota.</p>`),
      );
      expect(footnotes).toEqual([
        { label: '1', text: 'O termo é recente. Fontes Ver o prólogo.' },
        { label: '2', text: 'Outra nota.' },
      ]);
    });

    it('keeps the text of a review that sets the work it reviews, marked as a reference list, before it', async () => {
      const document = await parse(
        page(`<div id="references" class="section clearfix"><div class="reference">${ENTRIES[0]}</div></div>
          <div id="text" class="section"><h2>Texte intégral</h2><p>${PROSE}</p>
            <h2 class="texte">Un premier thème</h2><p>${PROSE}</p><h2 class="texte">Un second thème</h2><h3>Suite</h3><p>${PROSE}</p></div>
          <div id="authors" class="section"><h2>Auteur</h2><p>Jane Doe</p></div>
          <div class="tools"><h2>Partager</h2><p>Par courriel.</p></div>`),
      );
      expect(document.references.map((r) => r.text)).toEqual([ENTRIES[0]]);
      expect(document.body.map((s) => [s.title, s.sections.map((sub) => sub.title)])).toEqual([
        ['Texte intégral', []],
        ['Un premier thème', []],
        ['Un second thème', ['Suite']],
      ]);
    });

    it('finds marked lists in time linear in how many there are and how deep they nest', async () => {
      await expectLinear(
        (n) =>
          page(
            `<h2>Notes</h2><p>${PROSE}</p>${'<p>A note.</p><ol class="references"><li>Roe R. A cited work. 2020.</li></ol>'.repeat(n)}`,
          ),
        (html) => parseHtml(html),
        { from: 500, to: 8000 },
      );
      await expectLinear(
        (n) =>
          page(
            `<h2>Notes</h2><p>${PROSE}</p>${`${'<div class="references">'.repeat(200)}short${'</div>'.repeat(200)}`.repeat(n)}`,
          ),
        (html) => parseHtml(html),
        { from: 5, to: 80 },
      );
    });

    it.each([
      ['an ordinary list', `<h2>Results</h2><ul>${items}</ul>`],
      ['further reading', `<h2>Results</h2><p>Ours.</p><h3>Further reading</h3><ul>${items}</ul>`],
      [
        'recommended articles',
        `<h2>Results</h2><p>Ours.</p><h3>Recommended articles</h3><ul class="references">${items}</ul>`,
      ],
      [
        'the paper’s own links',
        '<h2>Results</h2><p>Ours.</p><ul class="references"><li><a href="/data">Roe R. deposited data and code for this work</a></li></ul>',
      ],
      [
        'a region named for having references',
        `<h2>Results</h2><div class="has-references">${ENTRIES.map((entry) => `<p>${entry}</p>`).join('')}</div>`,
      ],
    ])('leaves %s in the body', async (_, main) => {
      const { references, text } = await read(main);
      expect(references).toEqual([]);
      expect(text).toContain('Roe R.');
    });
  });

  it('keeps the parts of a citation a page sets outside its <cite>, and the space before a DOI', async () => {
    const document = await parse(
      page(`<h2>Introduction</h2><p>${PROSE}</p><div class="section ref-list"><h2>References</h2><ol class="cit-list">
        <li><span class="ref-label ref-label-empty"></span><a class="rev-xref-ref" href="#xref-ref-1-1">↵</a><div class="cit ref-cit"><div class="cit-metadata"><ol class="cit-auth-list"><li><span class="cit-auth"><span class="cit-name-surname">Roe</span> <span class="cit-name-given-names">RA</span></span>, </li><li><span class="cit-auth"><span class="cit-name-surname">Doe</span> <span class="cit-name-given-names">J</span></span>, <span class="cit-etal">et al.</span></li></ol><cite> (<span>2019</span>) <span>A cited work</span>. <abbr>J Tests</abbr> 5: 1–9.<span class="cit-pub-id-sep"> </span><span class="cit-pub-id">doi:10.1000/xyz</span></cite></div><div class="cit-extra"><a href="/lookup/external-ref?access_num=10.1000/xyz&amp;link_type=DOI">CrossRef</a><a href="{openurl}?q">OpenUrl</a></div></div></li>
        <li><span class="label">2.</span> Poe E. <cite>A History of Tests</cite>. Baltimore; 1845. <a href="https://scholar.google.com/x">https://scholar.google.com/x</a></li>
      </ol></div>`),
    );
    expect(document.references.map(({ label, text }) => [label, text])).toEqual([
      [undefined, 'Roe RA, Doe J, et al. (2019) A cited work. J Tests 5: 1–9. doi:10.1000/xyz'],
      ['2', 'Poe E. A History of Tests. Baltimore; 1845.'],
    ]);
  });

  it('reads the identifiers a Highwire page links through its own resolver', async () => {
    const document = await parse(
      page(`<h2>Introduction</h2><p>${PROSE}</p><div class="section ref-list"><h2>References</h2><ol>
        <li><span class="ref-label">1.</span><div class="cit ref-cit" data-doi="10.1000/Attr.1"><cite>Roe R. A cited work. 2020.</cite>
          <a href="{openurl}?query=rft.jtitle%253DJ"><span>OpenUrl</span></a></div></li>
        <li><span class="ref-label">2.</span><div class="cit ref-cit"><cite>Doe J. Another work. 2021.</cite>
          <a href="/lookup/external-ref?access_num=10.1000/link.2&amp;link_type=DOI"><span>CrossRef</span></a>
          <a href="/lookup/external-ref?access_num=31774959&amp;link_type=MED&amp;atom=%2Fbiorxiv.atom"><span>PubMed</span></a></div></li>
        <li><span class="ref-label">3.</span><div class="cit ref-cit"><cite>Poe E. A web page. <a href="https://example.com/page">https://example.com/page</a></cite>
          <a href="/lookup/google-scholar?link_type=googlescholar"><span>Google Scholar</span></a></div></li>
        <li><span class="ref-label">4.</span><div class="cit ref-cit"><cite>Moe M. A fourth work. 2018.</cite>
          <a href="/lookup/external-ref?access_num=https://doi.org/10.1000/whole.4&amp;link_type=DOI"><span>CrossRef</span></a></div></li>
      </ol></div>`),
    );
    expect(document.references.map(({ doi, pmid, url }) => ({ doi, pmid, url }))).toEqual([
      { doi: '10.1000/attr.1', pmid: undefined, url: undefined },
      { doi: '10.1000/link.2', pmid: '31774959', url: undefined },
      { doi: undefined, pmid: undefined, url: 'https://example.com/page' },
      { doi: '10.1000/whole.4', pmid: undefined, url: undefined },
    ]);
  });

  it('falls back to citation_reference tags when the page has no reference list', async () => {
    const document = await parse(
      page(
        `<h2>Introduction</h2><p>${PROSE}</p>`,
        '<meta name="citation_reference" content="citation_title=A cited work;citation_author=R Roe;citation_journal_title=J Tests;citation_year=2020;citation_doi=10.1000/xyz">',
      ),
    );
    expect(document.references).toEqual([
      {
        authors: ['R Roe'],
        doi: '10.1000/xyz',
        label: '1',
        source: 'J Tests',
        text: 'R Roe. A cited work. *J Tests*. 2020 doi:10.1000/xyz',
        title: 'A cited work',
        year: '2020',
      },
    ]);
  });

  it('keeps a bare URL in one citation_reference field from taking in the escape the next one writes', async () => {
    const document = await parse(
      page(
        `<h2>Introduction</h2><p>${PROSE}</p>`,
        '<meta name="citation_reference" content="citation_title=T;citation_volume=https://a.co/x;citation_pages=&lt;img src=x&gt;">',
      ),
    );
    expect(document.references[0]?.text).toBe('T. <https://a.co/x>:\\<img src=x>');
  });
});

describe('document-sized lists', () => {
  /** V8 rejects a call spreading ~120,000 arguments, so the case runs past that on Node. */
  it('reads a container of 200,000 paragraphs', async () => {
    const document = await parse(page(`<h2>Intro</h2><div>${'<p>x</p>'.repeat(200_000)}</div>`));
    const intro = document.body.find((section) => section.title === 'Intro');
    expect(intro?.blocks).toHaveLength(200_000);
  });
});

describe('lookups per item', () => {
  const institutions = (n: number) =>
    page(
      `<h2>Introduction</h2><p>${PROSE}</p>`,
      `<meta name="citation_author" content="Roe, Rita">${Array.from(
        { length: n },
        (_, i) => `<meta name="citation_author_institution" content="Institution ${i}">`,
      ).join('')}`,
    );

  it('reads an author with 50,000 distinct institutions in linear time', async () => {
    await expectLinear(institutions, parse, { from: 50_000 / 16, to: 50_000 });
    const document = await parse(institutions(3));
    expect(document.metadata.authors?.at(-1)?.affiliations).toEqual([1, 2, 3]);
  }, 60_000);

  it('keeps each author’s institutions once, in the order the tags give them', async () => {
    const document = await parse(
      page(
        `<h2>Introduction</h2><p>${PROSE}</p>`,
        [
          '<meta name="citation_author" content="Roe, Rita">',
          '<meta name="citation_author_institution" content="Second">',
          '<meta name="citation_author_institution" content="University of Somewhere">',
          '<meta name="citation_author_institution" content="Second">',
        ].join(''),
      ),
    );
    expect(document.metadata.affiliations).toEqual(['University of Somewhere', 'Second']);
    expect(document.metadata.authors?.map((a) => a.affiliations)).toEqual([[0], undefined, [1, 0]]);
  });

  /** A page whose introduction holds `n` links to `href` followed by a number. */
  const links = (href: string, n: number) =>
    page(
      `<h2>Introduction</h2><p>${PROSE}${Array.from(
        { length: n },
        (_, i) => `<a href="${href}${i}">x</a> `,
      ).join('')}</p>`,
    );

  it('reads 50,000 links to fragments the page does not hold in linear time', async () => {
    await expectLinear((n) => links('/articles/1#nowhere', n), parse, {
      from: 50_000 / 16,
      to: 50_000,
    });
  }, 60_000);

  it.each([
    ['/articles/1#nowhere', /\[x\]\(https:\/\/example\.org\/articles\/1#nowhere0\)$/],
    ['#nowhere', / x$/],
  ])('reads a link to %j by whether it is in the page', async (href, text) => {
    const document = await parse(links(href, 1));
    expect(blocks(document.body)[0]).toMatchObject({ text: expect.stringMatching(text) });
  });

  it('reads a link as in-page when its decoded fragment names an element on the page', async () => {
    const document = await parse(
      page(
        `<h2>Introduction</h2><p id="ref one">${PROSE}<a href="/elsewhere#ref%20one">in</a> <a href="/elsewhere#ref%20two">out</a></p>`,
      ),
    );
    expect(blocks(document.body)[0]).toMatchObject({
      text: expect.stringMatching(/ in \[out\]\(https:\/\/example\.org\/elsewhere#ref%20two\)$/),
    });
  });
});

describe('the table budget', () => {
  it('repeats a spanned cell into at most a million characters of copies, and says so', async () => {
    const text = 'W '.repeat(5_000);
    const table = `<table id="t1"><tr><td colspan="512" rowspan="512">${text}</td></tr>${'<tr><td></td></tr>'.repeat(511)}</table>`;
    const document = await parse(page(`<h2>Results</h2><p>${PROSE}</p>${table}`));
    const block = document.body
      .flatMap((section) => section.blocks)
      .find((candidate) => candidate.type === 'table');
    expect(block?.type).toBe('table');
    const [own, ...covered] = block?.type === 'table' ? block.rows.flat() : [];
    const cell = text.trim();
    // The cell's own position keeps its text; each covered one holds a whole copy until the
    // next copy would pass the budget, and is empty after.
    expect(own).toBe(cell);
    expect(covered.filter((value) => value !== cell && value !== '')).toEqual([]);
    expect(covered.filter((value) => value === cell)).toHaveLength(
      Math.floor(1_000_000 / cell.length),
    );
    expect(
      document.diagnostics.warnings.filter((warning) => warning.code === 'truncated-input'),
    ).toMatchObject([{ where: 't1' }]);
  });
});

describe('long unclosed runs', () => {
  /** A page whose article holds `main` after an introduction, parsed. */
  const article = (main: string) => parse(page(`<h2>Introduction</h2><p>${PROSE}</p>${main}`));
  /** A page whose reference list holds one entry, `entry`. */
  const reference = (entry: string) =>
    article(`<h2>References</h2><ol class="references"><li id="r1">${entry}</li></ol>`);

  it.each([
    ['<', '<p>', ''],
    ['<meta', '<html><body>', ''],
    [' http-equiv=refresh', '<meta http-equiv=refresh', '>'],
    ['<script', '<p>', ''],
    // Tags with no text between them stay under the visible-text bound, so the headings are read.
    ['<title>', '', ''],
    ['<h1 id=a>', '<html><body>', ''],
    ['<title></h1>', '', ''],
    ['<h1><span>', '<html><body>', ''],
    ['<title><b>', '', ''],
    ['<span>', '<html><body><h1>', ''],
  ])('checks a page for an interstitial in time linear in a run of %j', async (run, lead, end) => {
    // Up to 480,000 characters, inside the 512 KiB an interstitial is read to.
    const to = 4 ** 4 * Math.floor(480_000 / run.length / 4 ** 4);
    await expectLinear((n) => `${lead}${run.repeat(n)}${end}`, standInFailure, {
      from: to / 4 ** 4,
      to,
    });
  });

  it('still reads a redirect stub whose content comes before its http-equiv', async () => {
    expect(
      await parseHtml(
        '<html><head><meta content="0;URL=https://example.org/a" http-equiv="Refresh"></head></html>',
      ),
    ).toMatchObject({
      error: {
        message: 'The page is a redirect stub to https://example.org/a, not the document',
        reason: 'blocked',
      },
      ok: false,
    });
  });

  it.each([
    ['<annotation', '<p>x <script type="math/mml">', '</script></p>'],
    ['\\(', '<p>', '</p>'],
    ['\\[', '<p><span class="mathjax">', '</span></p>'],
  ])('reads math in time linear in a run of unclosed %j', async (run, lead, end) => {
    await expectLinear((n) => `${lead}${run.repeat(n)}${end}`, article, {
      from: 500,
      to: 32_000,
    });
  });

  it('reads delimited TeX as math and an unclosed delimiter as text', async () => {
    const document = await article(
      '<p>From \\(a\\) and $$b$$ to \\[c <span class="mathjax">$d$ and \\(e</span></p>',
    );
    expect(blocks(document.body).at(-1)).toEqual({
      text: 'From $a$ and $b$ to \\\\[c $d$ and \\\\(e',
      type: 'paragraph',
    });
  });

  it.each([
    [', ;|', 'a', 'b'],
    ['10.1234/.', 'A work. ', '"'],
    ['arxiv.org/abs/', 'A work. <a href="https://arxiv.org/abs/', '!">arXiv</a>'],
    ['arxiv.org/abs/', 'A work. https://', '!'],
    ['arXiv: ', 'A work. ', '!'],
    ['1', 'A work. arXiv:', '!'],
    ['hep-th/', 'A work. ', '!'],
  ])('reads a reference in time linear in a run of %j', async (run, lead, end) => {
    await expectLinear((n) => `${lead}${run.repeat(n)}${end}`, reference, {
      from: 250,
      to: 16_000,
    });
  });

  it('reads a DOI in reference text and an arXiv ID from a link, its version kept (#65)', async () => {
    const document = await reference(
      'Roe R. A work. doi:10.1234/Ab.5. <a href="https://arxiv.org/abs/2401.12345v2">arXiv</a>',
    );
    expect(document.references).toMatchObject([{ arxiv: '2401.12345v2', doi: '10.1234/ab.5' }]);
  });

  it.each([
    ['A. Author. Old paper. arXiv:hep-th/9711200, 1997.', 'hep-th/9711200'],
    ['A. Author. Knots. arXiv:math.GT/0309136.', 'math/0309136'],
    ['A. Author. Old paper. Nucl. Phys. B 1 (1998) 1, hep-th/9711200.', 'hep-th/9711200'],
    ['A. Author. arXiv:cond-mat/0501001v2.', 'cond-mat/0501001v2'],
    ['C. Author. Newer. arXiv:2105.00001v2.', '2105.00001v2'],
    ['B. Author. New. <a href="https://arxiv.org/abs/2105.00001">link</a>.', '2105.00001'],
    ['B. Author. New. <a href="https://arxiv.org/abs/2105.00001v3">link</a>.', '2105.00001v3'],
    ['B. Author. New. <a href="https://arxiv.org/pdf/2105.00001">link</a>.', '2105.00001'],
    ['B. Author. Old. <a href="http://arxiv.org/abs/hep-th/9711200">link</a>.', 'hep-th/9711200'],
  ])('reads the arXiv ID in reference %j (#65)', async (entry, arxiv) => {
    const document = await reference(entry);
    expect(document.references[0]?.arxiv).toBe(arxiv);
  });

  it.each([
    'D. Author. Data and/1234567 samples.',
    'D. Author. arXiv:foo-bar/9901001.',
    'D. Author. A preprint, hep-th/0805123.',
    'D. Author. Phys. Rev. 1999.12345 (2001).',
    'E. Author. <a href="https://example.org/abs/2105.00001">link</a>.',
  ])('reads no arXiv ID in reference %j (#65)', async (entry) => {
    const document = await reference(entry);
    expect(document.references[0]?.arxiv).toBeUndefined();
  });

  it.each([
    ['10.1002/(SICI)1097-4636(199907)', '10.1002/(sici)1097-4636(199907)'],
    ['(doi: 10.1234/xyz).', '10.1234/xyz'],
    ['"10.1234/abc".', '10.1234/abc'],
    ['doi: 10.1234/abc: more', '10.1234/abc'],
  ])('reads the DOI in reference text %j without what closes it', async (text, doi) => {
    const document = await reference(`Roe R. A work. ${text}`);
    expect(document.references[0]?.doi).toBe(doi);
  });

  it('reads the arXiv IDs an arXiv DOI names in the front matter and references (#76)', async () => {
    const document = await parse(
      page(
        `<h2>Introduction</h2><p>${PROSE}</p><h2>References</h2><ol class="references">` +
          '<li id="r1">Roe R. A work. <a href="https://doi.org/10.48550/arXiv.2105.00001">doi</a></li>' +
          '<li id="r2">Roe R. Another. doi:10.48550/arXiv.2105.00001 ' +
          '<a href="https://arxiv.org/abs/2105.00001v3">arXiv</a></li></ol>',
      ).replace('doi:10.1234/ABC.5', '10.48550/arXiv.1706.03762'),
    );
    expect(document.metadata.identifiers).toEqual({
      arxiv: '1706.03762',
      doi: '10.48550/arxiv.1706.03762',
    });
    expect(document.references.map(({ arxiv, doi }) => ({ arxiv, doi }))).toEqual([
      { arxiv: '2105.00001', doi: '10.48550/arxiv.2105.00001' },
      { arxiv: '2105.00001v3', doi: '10.48550/arxiv.2105.00001' },
    ]);
    const tagged = await parse(
      page(
        `<h2>Introduction</h2><p>${PROSE}</p>`,
        '<meta name="citation_reference" content="citation_title=A cited work;citation_doi=10.48550/arXiv.hep-th/9711200">',
      ),
    );
    expect(tagged.references[0]).toMatchObject({
      arxiv: 'hep-th/9711200',
      doi: '10.48550/arxiv.hep-th/9711200',
    });
  });

  it('reads preformatted text in time linear in a run of spaces inside it', async () => {
    await expectLinear((n) => `<pre>\na${' '.repeat(n)}b \n</pre>`, article, {
      from: 2_000,
      to: 512_000,
    });
    const document = await article('<pre>\n  a  b \n\n</pre>');
    expect(blocks(document.body).at(-1)).toEqual({ text: '  a  b', type: 'code' });
  });
});

describe('deep nesting', () => {
  it('renders quotes nested 1,000 deep around 1,000 paragraphs at under four times the page', async () => {
    const paragraphs = Array.from({ length: 1_000 }, (_, i) => `<p>p${i}</p>`).join('');
    const html = page(
      `<h2>Intro</h2><p>${PROSE}</p>${'<blockquote><p>a</p>'.repeat(1_000)}${paragraphs}${'</blockquote>'.repeat(1_000)}`,
    );
    const document = await parse(html);
    const markdown = toMarkdown(document);
    expect(markdown).toContain('p999');
    expect(markdown.length).toBeLessThan(4 * html.length);
    expect(truncations(document)).toHaveLength(1);
  });

  /** Each nesting: what opens a level, the content at the bottom, and what closes a level. */
  const NESTINGS: [string, string, string, string][] = [
    ['<b>', '<b>', 'deep text', '</b>'],
    ['<blockquote>', '<blockquote>', 'deep text', '</blockquote>'],
    ['<ul><li>', '<ul><li>', 'deep text', '</li></ul>'],
    ['<table><tr><td>', '<table><tr><td>', 'deep text', '</td></tr></table>'],
    ['<div> around a section', '<div>', '<h2>Sub</h2><p>deep text</p>', '</div>'],
    ['<span> around a paragraph', '<span>', '<p>deep text</p>', '</span>'],
    ['<p><li><td>', '<p><li><td>', 'deep text', ''],
    ['<div/>', '<div/>', 'deep text', ''],
  ];
  const nested = ([, open, inner, close]: (typeof NESTINGS)[number], depth: number) =>
    page(`<h2>Intro</h2><p>${PROSE}</p>${open.repeat(depth)}${inner}${close.repeat(depth)}`);
  /** Paragraphs in articles nested `depth` deep, with no region around them. */
  const articles = (depth: number) =>
    `<html><body>${'<article><p>Prose here.</p>'.repeat(depth)}deep text${'</article>'.repeat(depth)}</body></html>`;

  it.each(NESTINGS)(
    'reads %s nested 100,000 deep, keeping the deep text and warning once',
    async (...nesting) => {
      const document = await parse(nested(nesting, 100_000));
      expect(toMarkdown(document)).toContain('deep text');
      expect(truncations(document)).toHaveLength(1);
    },
  );

  it('reads <article><p> nested 100,000 deep with no region around it', async () => {
    const document = await parse(articles(100_000));
    expect(toMarkdown(document)).toContain('deep text');
    expect(truncations(document)).toHaveLength(1);
  });

  it.each(NESTINGS)('reads %s in time linear in its depth', async (...nesting) => {
    await expectLinear((depth) => nested(nesting, depth), parse, { from: 1_000, to: 16_000 });
  });

  it('reads <article><p> in time linear in its depth', async () => {
    await expectLinear(articles, parse, { from: 1_000, to: 16_000 });
  });

  it('keeps 1,000 unclosed paragraphs, items, and cells, and the tags inside scripts, comments, and attributes, without a warning', async () => {
    const tags = '<div>'.repeat(1_000);
    const document = await parse(
      page(
        `<h2>Intro</h2><p>${PROSE}</p>${'<p>a'.repeat(1_000)}<ul>${'<li>b'.repeat(1_000)}</ul>` +
          `<table>${`<tr>${'<td>c'.repeat(500)}`.repeat(2)}</table><script>${tags}</script><!--${tags}-->` +
          `<p title="${tags}">d</p>`,
      ),
    );
    const found = blocks(document.body);
    const list = found.find((block) => block.type === 'list');
    const table = found.find((block) => block.type === 'table');
    expect(found.filter((block) => block.type === 'paragraph' && block.text === 'a')).toHaveLength(
      1_000,
    );
    expect(list?.type === 'list' && list.items.length).toBe(1_000);
    expect(table?.type === 'table' && table.rows.flat().length).toBe(1_000);
    expect(found.at(-1)).toEqual({ text: 'd', type: 'paragraph' });
    expect(truncations(document)).toEqual([]);
  });

  /** Chains nested 250 deep: what opens a level, the content at the bottom, what closes a level, and what holds each chain. */
  const CHAINS: [string, string, string, string, (chain: string) => string][] = [
    [
      '<article><p>',
      '<article><p>Prose here.</p>',
      '',
      '</article>',
      (chain) => `<html><body>${chain}</body></html>`,
    ],
    ['<div> around an <h2>', '<div>', '<h2>Sub</h2><p>y</p>', '</div>', (chain) => page(chain)],
    ['<span> around a <p>', '<span>', '<p>y</p>', '</span>', (chain) => page(chain)],
    [
      '<div> in a <figure> caption',
      '<div>',
      '<p>Fig. 1. A caption.</p>',
      '</div>',
      (chain) => page(`<figure><img src="f.png">${chain}</figure>`),
    ],
    [
      '<code> around a link',
      '<code>',
      '<a href="https://example.org/x">y</a>',
      '</code>',
      (chain) => page(`<h2>Intro</h2><p>${chain}</p>`),
    ],
    [
      '<span class="equation"> around a <p>',
      '<span class="equation">',
      '<p>y</p>',
      '</span>',
      (chain) => page(`<h2>Intro</h2>${chain}`),
    ],
    [
      '<div class="figure"> around a <p>',
      '<div class="figure">',
      '<p>y</p>',
      '</div>',
      (chain) => page(`<h2>Intro</h2>${chain}`),
    ],
    [
      '<h2> around a long heading',
      '<h2>',
      `Sub${' w'.repeat(2_000)}`,
      '</h2>',
      (chain) => page(chain),
    ],
  ];

  it.each(CHAINS)(
    'reads 250-deep chains of %s, repeated to 1 MiB, within three times the same tags laid flat',
    async (_, open, inner, close, hold) => {
      const repeated = (chain: string) => chain.repeat(Math.floor(2 ** 20 / hold(chain).length));
      const deep = hold(repeated(open.repeat(250) + inner + close.repeat(250)));
      const flat = hold(repeated((open + close).repeat(250) + inner));
      await expectWithin(
        () => parse(deep),
        () => parse(flat),
        3,
      );
    },
    120_000,
  );
});

/** The `truncated-input` warnings a document reports. */
function truncations(document: ScholarlyDocument) {
  return document.diagnostics.warnings.filter((warning) => warning.code === 'truncated-input');
}

/**
 * Expect `run` to take less than `factor` times the CPU time `baseline` takes. Each side's
 * time is its fastest of a few calls, the two sides alternating so a busy spell slows both.
 */
async function expectWithin(
  run: () => Promise<unknown>,
  baseline: () => Promise<unknown>,
  factor: number,
): Promise<void> {
  const cpuMs = async (call: () => Promise<unknown>) => {
    const before = process.threadCpuUsage();
    await call();
    const after = process.threadCpuUsage(before);
    return (after.user + after.system) / 1000;
  };
  await run();
  await baseline();
  let runMs = Number.POSITIVE_INFINITY;
  let baselineMs = Number.POSITIVE_INFINITY;
  for (let sample = 0; sample < 3; sample++) {
    runMs = Math.min(runMs, await cpuMs(run));
    baselineMs = Math.min(baselineMs, await cpuMs(baseline));
  }
  expect(runMs, `${runMs.toFixed(0)} ms against ${baselineMs.toFixed(0)} ms`).toBeLessThan(
    factor * baselineMs,
  );
}
