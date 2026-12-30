/**
 * @fileoverview Recognizes a page that stands in for the document: a bot-protection
 * challenge, an access-denied page from a CDN, an HTTP error page, a redirect stub, or
 * arXiv's page for a paper it has no HTML of. Fetchers commonly receive one with a 200,
 * 403, or 404 status, and parsing it as an article would produce a document about "Just a
 * moment...". Only the raw markup is inspected, so no DOM is built.
 * @module src/html/interstitial
 */
import type { ParseFailure } from '../model/result.js';

/** Interstitials are small; anything larger is a real page with more than a challenge on it. */
const MAX_INTERSTITIAL_CHARS = 512 * 1024;

/** Visible text past which a page carries content of its own, whatever scripts it loads. */
const MAX_INTERSTITIAL_TEXT = 3000;

/** Signatures of challenge and block pages, each with the name it is reported as. */
const SIGNATURES: [RegExp, string][] = [
  [
    /<title>\s*Just a moment\.\.\.\s*<\/title>|challenges\.cloudflare\.com|_cf_chl_opt|cf-browser-verification|Enable JavaScript and cookies to continue|Checking if the site connection is secure/i,
    'a Cloudflare challenge page',
  ],
  // Without the `!`, the page a session gets once it sends too many requests.
  [/<title>\s*Attention Required!? \| Cloudflare/i, 'a Cloudflare block page'],
  [/captcha-delivery\.com/i, 'a DataDome challenge page'],
  [/_Incapsula_Resource|Incapsula incident ID/i, 'an Imperva challenge page'],
  [/distil_r_captcha/i, 'a Distil Networks challenge page'],
  [/id=["']px-captcha["']/i, 'a HUMAN (PerimeterX) challenge page'],
  [/AwsWafIntegration|awswaf\.com/i, 'an AWS WAF challenge page'],
  [/<title>\s*Radware Bot Manager|perfdrive\.com\/aperture/i, 'a Radware challenge page'],
  [/errors\.edgesuite\.net|<title>\s*Access Denied\s*<\/title>/i, 'an access-denied page'],
  [/<title>\s*Client Challenge\s*<\/title>/i, 'a bot-protection challenge page'],
  [/Vercel Security Checkpoint/i, 'a Vercel security checkpoint'],
  [/Sucuri WebSite Firewall/i, 'a Sucuri firewall page'],
  [
    /<title>\s*(?:Making sure you(?:'|&#39;|’)re not a bot|Checking your browser)/i,
    'a bot-check page',
  ],
  [
    /\b(?:verify (?:that )?you are (?:a )?human|are you a robot|unusual traffic from your (?:computer|network))\b/i,
    'a bot-check page',
  ],
];

/**
 * Every `<meta>` tag's text, each read to its `>` or the next `<`: a tag pattern that
 * reads to the next `>` rereads the rest of the page from each of a run of unclosed tags.
 */
const META_TAG = /<meta\b[^<>]*/gi;

/** A refresh tag's `content`: its delay, then the URL it redirects to. */
const REFRESH_TARGET = /content=["']?\s*\d+\s*;\s*url=\s*['"]?([^'">\s]+)/i;

/**
 * Each `<title>` and `<h1>` holding text and at most 64 inline tags alone (`<h1><span>404</span>
 * Not Found</h1>`), its content in group 2. The content stops at any other tag, and the
 * opening tag at the next `<`, so each try reads no further than the next such tag. The
 * bound keeps a run of inline tags from repeating the group past where JavaScriptCore's
 * regex JIT hands the match to its interpreter, which takes about 50 times as long.
 */
const HEADING =
  /<(title|h1)\b[^<>]*>([^<]*(?:<\/?(?:a|b|code|em|font|i|small|span|strong|u)\b[^<>]*>[^<]*){0,64})<\/\1\s*>/gi;

/** A heading's text: its inline tags removed, a no-break space read as a space, whitespace collapsed. */
function headingText(content: string): string {
  return content
    .replace(/<[^<>]*>/g, '')
    .replace(/&(?:nbsp|#160|#xa0);/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Messages arXiv shows in place of a paper it could not convert. */
export const CONVERSION_FAILED =
  /No HTML for|HTML is not available|Conversion to HTML had a Fatal error|conversion failed/i;

/** The failure message for arXiv's page for a paper it has no HTML conversion of. */
export const NO_CONVERSION = 'The page reports that no HTML conversion of the paper is available';

/** arXiv's page for an ID it has no paper under, or for a withdrawn version. */
const NO_PAPER = /^No document for |^This version of .+ has been withdrawn/;

/**
 * An HTTP status line as a whole heading: a 4xx or 5xx code, after Tomcat's `HTTP Status `
 * or Jetty's `Error ` where those servers write one, and a reason phrase servers send for
 * it (RFC 9110's, and the variants nginx and Apache write, optionally closed by a period),
 * or IIS's ` - ` and a sentence (`404 - File or directory not found.`). A heading such as
 * `500 Years of Printing` is not one, nor is `404 - A Study of Link Rot`, which no period closes.
 */
const HTTP_ERROR =
  /^(?:HTTP Status |Error )?([45]\d\d)(?: - [^<>]{1,78}\.|(?: | – )(?:Bad Request|Unauthorized|Payment Required|Forbidden|Not Found|Method Not Allowed|Not Acceptable|Proxy Authentication Required|Request Time-?out|Conflict|Gone|Length Required|Precondition Failed|(?:Request Entity|Payload|Content) Too Large|(?:Request-)?URI Too (?:Long|Large)|Unsupported Media Type|(?:Requested )?Range Not Satisfiable|Expectation Failed|I['’]m a teapot|Misdirected Request|Unprocessable (?:Entity|Content)|Locked|Failed Dependency|Too Early|Upgrade Required|Precondition Required|Too Many Requests|Request Header (?:Fields|Or Cookie) Too Large|Unavailable For Legal Reasons|Client Closed Request|Internal Server Error|Not Implemented|Bad Gateway|Service (?:Temporarily )?Unavailable|Gateway Time-?out|HTTP Version Not Supported|Variant Also Negotiates|Insufficient Storage|Loop Detected|Not Extended|Network Authentication Required)\.?)$/i;

/**
 * A server error's reason phrase as a whole heading with no code, as Fastly and Varnish
 * write it (`<h1>Service Unavailable</h1>`). Phrases a paper's title could be (`Conflict`,
 * `Gone`) are left out.
 */
const BARE_ERROR =
  /^(?:Internal Server Error|Bad Gateway|Service (?:Temporarily )?Unavailable|Gateway Time-?out|Too Many Requests)\.?$/i;

/** A sign-in form's heading: a site sends a reader without access there from the article's address. */
const SIGN_IN = /^(?:log[ -]?in|sign[ -]?in)$/i;
const PASSWORD_FIELD = /<input\b[^<>]*\btype=["']?password/i;

/** Highwire's tag naming a paper, or Digital Commons' copy of it. Only a paper's own page carries one, whatever its title. */
const PAPER_TITLE_TAG = /\bname=["']?(?:bepress_)?citation_title["'\s]/i;

/** Dublin Core's title tag. */
const DC_TITLE_TAG = /\bname=["']?dc\.title["'\s]/i;

/** A tag's `content`, up to its closing quote or the `<` that {@link META_TAG} stops at. */
const TAG_CONTENT = /\bcontent=(?:"([^"]*)|'([^']*))/i;

const PAGE_TITLE = /<title\b[^<>]*>([^<]*)/i;

/** The name a site gives its sign-in page: `Sign in to your account`, `User login`. */
const SIGN_IN_NAME = /^(?:log|sign)[ -]?in\b|\b(?:log|sign)[ -]?in$/i;

/** Whether a title names a sign-in or error page, alone or beside its site's name: `Journal of Trees | Sign in`. */
function namesStandIn(title: string): boolean {
  return [title, ...title.split(/ [|·•–—-] |: /)].some((name) =>
    [SIGN_IN_NAME, HTTP_ERROR, BARE_ERROR].some((page) => page.test(name)),
  );
}

/**
 * Whether a page's tags name the work it holds. Some sites write `DC.title` on every page,
 * their sign-in and error pages too, so it counts only where neither it nor the page's own
 * title names such a page.
 */
function namesWork(metaTags: readonly string[], html: string): boolean {
  if (metaTags.some((tag) => PAPER_TITLE_TAG.test(tag))) return true;
  const titles = metaTags
    .filter((tag) => DC_TITLE_TAG.test(tag))
    .map((tag) => {
      const [, double, single] = TAG_CONTENT.exec(tag) ?? [];
      return headingText(double ?? single ?? '');
    })
    .filter(Boolean);
  if (titles.length === 0) return false;
  return ![...titles, headingText(PAGE_TITLE.exec(html)?.[1] ?? '')].some(namesStandIn);
}

/**
 * The failure a page standing in for the document reports, or undefined for a real page.
 * arXiv's page for a paper it has no HTML conversion of is `empty`, as the paper has no
 * such form, and so is its page for an ID with no paper or a withdrawn version; a
 * challenge, access-denied, error, or sign-in page, or a redirect stub, is `blocked`. A page
 * carrying scholarly citation metadata or substantial text never
 * stands in, so a bot-protection script loaded by a real article does not trip this;
 * arXiv's phrases count only inside a `<title>` or `<h1>` that holds text and inline
 * markup alone, a status line only as the whole of one.
 */
export function standInFailure(html: string): ParseFailure | undefined {
  if (html.length > MAX_INTERSTITIAL_CHARS) return;
  const metaTags = html.match(META_TAG) ?? [];
  if (namesWork(metaTags, html)) return;
  if (visibleText(html).length > MAX_INTERSTITIAL_TEXT) return;
  const headings = Array.from(html.matchAll(HEADING), (match) => headingText(match[2] ?? ''));
  if (headings.some((heading) => CONVERSION_FAILED.test(heading)))
    return { message: NO_CONVERSION, reason: 'empty' };
  if (headings.some((heading) => NO_PAPER.test(heading)))
    return { message: 'The page reports that arXiv has no such paper or version', reason: 'empty' };
  const blocked = (message: string): ParseFailure => ({ message, reason: 'blocked' });
  const match = SIGNATURES.find(([pattern]) => pattern.test(html));
  if (match) return blocked(`The page is ${match[1]}, not the document`);
  const status = headings.map((heading) => HTTP_ERROR.exec(heading)?.[1]).find(Boolean);
  if (status) return blocked(`The page is an HTTP ${status} error page, not the document`);
  if (headings.some((heading) => BARE_ERROR.test(heading)))
    return blocked('The page is a server error page, not the document');
  if (headings.some((heading) => SIGN_IN.test(heading)) && PASSWORD_FIELD.test(html))
    return blocked('The page is a sign-in page, not the document');
  const refresh = metaTags.map(redirectTarget).find(Boolean);
  if (refresh)
    return blocked(
      `The page is a redirect stub to ${refresh.replace(/&amp;/g, '&')}, not the document`,
    );
  return;
}

/**
 * Where a `<meta http-equiv="refresh">` tag redirects to, its attributes in either order.
 * Each attribute is searched for once within the tag, never from every place in it.
 */
function redirectTarget(tag: string): string | undefined {
  return /http-equiv=["']?refresh/i.test(tag) ? REFRESH_TARGET.exec(tag)?.[1] : undefined;
}

/** Text a reader would see: scripts, styles, and tags removed, whitespace collapsed. */
function visibleText(html: string): string {
  return withoutHiddenElements(html)
    .replace(/<[^<>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Elements whose content a reader never sees. */
const HIDDEN_ELEMENT = /<(script|style|noscript|template)\b/gi;

/**
 * `html` with each script, style, noscript, and template element, from its opening tag to
 * the first closing tag of its name, replaced by a space; an opening tag with no closing
 * tag after it stays. Each closing tag is found with one forward search, and a name with
 * no closing tag left is not searched for again, so a run of unclosed openers is read once.
 */
function withoutHiddenElements(html: string): string {
  const unclosed = new Set<string>();
  let out = '';
  let copied = 0;
  for (const open of html.matchAll(HIDDEN_ELEMENT)) {
    const name = open[1]?.toLowerCase() ?? '';
    if (open.index < copied || unclosed.has(name)) continue;
    const close = new RegExp(`</${name}\\s*>`, 'gi');
    close.lastIndex = open.index + open[0].length;
    const end = close.exec(html);
    if (!end) {
      unclosed.add(name);
      continue;
    }
    out += `${html.slice(copied, open.index)} `;
    copied = end.index + end[0].length;
  }
  return out + html.slice(copied);
}
