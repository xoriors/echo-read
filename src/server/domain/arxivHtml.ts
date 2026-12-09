/**
 * Reading arXiv's HTML rendering of a paper.
 *
 * arXiv renders LaTeX to HTML with LaTeXML, which gives every section a stable
 * anchor (`S3`, `S3.SS2`, `A1`) and a numbered heading. That outline is what
 * lets a brief link a claim back to the section it came from — and lets the
 * server check that a section the model cites really exists.
 *
 * This is a deliberately small reader for one well-known generator, not a
 * general HTML parser: it finds section boundaries by their opening tags and
 * turns what lies between into plain text.
 */

export interface ParsedSection {
  id: string;
  number: string;
  title: string;
  level: number;
  text: string;
}

export interface ParsedFigure {
  id: string;
  kind: 'figure' | 'table' | 'algorithm';
  /** `Figure 3`, `Table 1`; empty when unnumbered. */
  label: string;
  caption: string;
  /** The innermost outline section it sits in. */
  sectionId: string | null;
  /** `src` (or an SVG object's `data`) as written, in order; resolved by the caller. */
  sources: string[];
  rows: string[][];
  lines: string[];
}

export interface ParsedPaperHtml {
  title: string;
  authors: string[];
  abstract: string;
  sections: ParsedSection[];
  codeUrl: string | null;
}

/** The LaTeXML classes that start a new section in the outline. */
const SECTION_CLASSES: Record<string, number> = {
  ltx_section: 1,
  ltx_appendix: 1,
  ltx_subsection: 2,
};

/** Start a boundary, but are never part of the outline. */
const SKIPPED_CLASSES = new Set(['ltx_bibliography']);

const SECTION_TAG = /<section\b([^>]*)>/gi;

export function parseArxivHtml(html: string): ParsedPaperHtml {
  const body = stripNoise(html);

  return {
    title: textOf(firstMatch(body, /<h1\b[^>]*class="[^"]*ltx_title_document[^"]*"[^>]*>([\s\S]*?)<\/h1>/i)),
    authors: authorsOf(body),
    abstract: abstractOf(body),
    sections: sectionsOf(body, boundariesOf(body)),
    codeUrl: codeUrlOf(body),
  };
}

/**
 * The paper's figures, tables and algorithms, each with its caption.
 *
 * Separate from {@link parseArxivHtml} because only the figures gallery
 * needs them, and walking every float of a long paper is not free.
 */
export function parseArxivFigures(html: string): ParsedFigure[] {
  const body = stripNoise(html);
  return figuresOf(body, boundariesOf(body));
}

/**
 * The page's `<base href>`, as written, when its head sets one: a browser
 * resolves the page's relative links (its images) against it, not the page.
 */
export function baseHrefOf(html: string): string | null {
  const head = html.slice(0, indexOrEnd(html, /<body\b/i));
  const tag = /<base\b([^>]*)>/i.exec(head);
  const href = tag ? attributeOf(tag[1], 'href') : null;
  return href ? decodeEntities(href) : null;
}

type Boundary = { index: number; id: string | null; level: number };

/** Where each outline section starts; a skipped section (the bibliography) has no id. */
function boundariesOf(body: string): Boundary[] {
  const boundaries: Boundary[] = [];

  for (const match of body.matchAll(SECTION_TAG)) {
    const attributes = match[1];
    const classes = attributeOf(attributes, 'class')?.split(/\s+/) ?? [];
    const id = attributeOf(attributes, 'id');

    if (classes.some((name) => SKIPPED_CLASSES.has(name))) {
      boundaries.push({ index: match.index!, id: null, level: 0 });
      continue;
    }

    const level = classes.map((name) => SECTION_CLASSES[name]).find((value) => value !== undefined);
    if (level !== undefined && id) boundaries.push({ index: match.index!, id, level });
  }
  return boundaries;
}

function sectionsOf(body: string, boundaries: Boundary[]): ParsedSection[] {

  // Everything after the article proper (footer, feedback widgets) is not text.
  const articleEnd = indexOrEnd(body, /<\/article>/i);

  const sections: ParsedSection[] = [];
  boundaries.forEach((boundary, position) => {
    if (!boundary.id) return;

    const end = Math.min(boundaries[position + 1]?.index ?? articleEnd, articleEnd);
    const region = body.slice(boundary.index, end);
    const headingMatch = /<h[1-6]\b[^>]*class="[^"]*ltx_title[^"]*"[^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(region);
    const headingHtml = headingMatch?.[1] ?? '';

    const number = textOf(firstMatch(headingHtml, /<span\b[^>]*class="[^"]*ltx_tag[^"]*"[^>]*>([\s\S]*?)<\/span>/i));
    const title = textOf(headingHtml.replace(/<span\b[^>]*class="[^"]*ltx_tag[^"]*"[^>]*>[\s\S]*?<\/span>/i, ''));
    const text = textOf(headingMatch ? region.replace(headingMatch[0], '') : region);

    sections.push({ id: boundary.id, number, title: title || number || boundary.id, level: boundary.level, text });
  });

  return sections;
}

/** Past this, a table is a data dump rather than something to look at. */
const MAX_TABLE_ROWS = 80;
const MAX_TABLE_COLUMNS = 24;
const MAX_ALGORITHM_LINES = 200;
const MAX_FIGURES = 120;

interface FigureNode {
  start: number;
  /** Index of the closing tag. */
  end: number;
  attributes: string;
  contentStart: number;
  children: FigureNode[];
}

/**
 * LaTeXML nests floats: a captioned figure may hold captioned panels ("(a)",
 * "(b)"), and an uncaptioned wrapper may hold two captioned algorithms. The
 * outermost element that has a caption of its own is the unit a reader means
 * by "Figure 3"; an uncaptioned wrapper is looked through.
 */
function figuresOf(body: string, boundaries: Boundary[]): ParsedFigure[] {
  const articleEnd = indexOrEnd(body, /<\/article>/i);
  const spans = sectionSpansOf(body, boundaries);
  const figures: ParsedFigure[] = [];

  const visit = (node: FigureNode): void => {
    if (figures.length >= MAX_FIGURES || node.start > articleEnd) return;
    const caption = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(withoutChildren(body, node))?.[1];
    if (caption === undefined) {
      node.children.forEach(visit);
      return;
    }
    const content = body.slice(node.contentStart, node.end);

    const id = attributeOf(node.attributes, 'id');
    if (!id) return;
    const classes = attributeOf(node.attributes, 'class') ?? '';
    // A footnote inside an unnumbered caption carries its own `ltx_tag_note`, which is not the float's label.
    const tag = /<span\b[^>]*class="(?![^"]*\bltx_tag_note\b)[^"]*\bltx_tag\b[^"]*"[^>]*>([\s\S]*?)<\/span>\s*(?:<\/span>\s*)?/i.exec(caption);
    let label = tag ? displayText(tag[0]).replace(/[:.\s]+$/, '') : '';
    let captionText = displayText(tag ? caption.replace(tag[0], '') : caption).replace(/^[:.\s]+/, '');
    if (!label) {
      // Some renderings print the label as plain caption text.
      const printed = /^((?:Figure|Fig\.|Table|Algorithm)\s*[A-Z]?\d+[a-z]?)\s*[:.]?\s*/i.exec(captionText);
      if (printed) {
        label = printed[1];
        captionText = captionText.slice(printed[0].length);
      }
    }
    // LaTeXML marks every float with its kind; the printed label is only for display.
    // Algorithms come as `ltx_algorithm` or, from the algorithm packages, `ltx_float_algorithm`.
    const kind = /\bltx_(?:float_)?algorithm\b/.test(classes) ? 'algorithm' : /\bltx_table\b/.test(classes) ? 'table' : 'figure';

    const sources = [...content.matchAll(/<(?:img\b[^>]*\bsrc|object\b[^>]*\bdata)="([^"]+)"/gi)].map((match) => decodeEntities(match[1]));
    figures.push({
      id,
      kind,
      label,
      caption: captionText,
      sectionId: sectionContaining(spans, node.start),
      sources: [...new Set(sources)],
      rows: kind === 'table' ? tableRowsOf(content) : [],
      lines: kind === 'algorithm' ? algorithmLinesOf(content) : [],
    });
  };

  figureTreeOf(body).forEach(visit);
  return figures;
}

/** Every `<figure>` with its nested ones, by matching open and close tags. */
function figureTreeOf(body: string): FigureNode[] {
  const roots: FigureNode[] = [];
  const open: FigureNode[] = [];
  for (const match of body.matchAll(/<(\/?)figure\b([^>]*)>/gi)) {
    if (!match[1]) {
      const node: FigureNode = { start: match.index!, end: body.length, attributes: match[2], contentStart: match.index! + match[0].length, children: [] };
      (open.at(-1)?.children ?? roots).push(node);
      open.push(node);
    } else {
      const node = open.pop();
      if (node) node.end = match.index!;
    }
  }
  return roots;
}

/** A figure's own markup, with its nested figures cut out. */
function withoutChildren(body: string, node: FigureNode): string {
  let own = '';
  let cursor = node.contentStart;
  for (const child of node.children) {
    own += body.slice(cursor, child.start);
    cursor = child.end;
  }
  return own + body.slice(cursor, node.end);
}

type SectionSpan = { start: number; end: number; id: string | null };

/** Where each outline section (or skipped one, with no id) opens and closes. */
function sectionSpansOf(body: string, boundaries: Boundary[]): SectionSpan[] {
  const byIndex = new Map(boundaries.map((boundary) => [boundary.index, boundary]));
  const open: Array<{ start: number; boundary: Boundary | undefined }> = [];
  const spans: SectionSpan[] = [];
  const close = (entry: { start: number; boundary: Boundary | undefined }, end: number): void => {
    if (entry.boundary) spans.push({ start: entry.start, end, id: entry.boundary.id });
  };
  for (const match of body.matchAll(/<(\/?)section\b[^>]*>/gi)) {
    if (!match[1]) open.push({ start: match.index!, boundary: byIndex.get(match.index!) });
    else {
      const entry = open.pop();
      if (entry) close(entry, match.index!);
    }
  }
  open.forEach((entry) => close(entry, body.length));
  return spans;
}

/** The innermost section still open at a position: a figure after a subsection closes belongs to its parent. */
function sectionContaining(spans: SectionSpan[], index: number): string | null {
  let innermost: SectionSpan | undefined;
  for (const span of spans) {
    if (span.start <= index && index < span.end && (!innermost || span.start > innermost.start)) innermost = span;
  }
  return innermost?.id ?? null;
}

/**
 * A table as a grid: a cell spanning rows or columns is repeated into every
 * position it covers, so later values stay under their own headers.
 */
function tableRowsOf(content: string): string[][] {
  const rows: string[][] = [];
  // Cells carried down from a rowspan above, by column: what, and for how many more rows.
  const carried: Array<{ text: string; rows: number } | undefined> = [];
  for (const row of content.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells: string[] = [];
    const fillCarried = (): void => {
      while (cells.length < MAX_TABLE_COLUMNS && carried[cells.length]) {
        const above = carried[cells.length]!;
        cells.push(above.text);
        carried[cells.length - 1] = above.rows > 1 ? { text: above.text, rows: above.rows - 1 } : undefined;
      }
    };
    for (const cell of row[1].matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi)) {
      fillCarried();
      const text = displayLine(cell[2]);
      const columns = spanOf(cell[1], 'colspan');
      const below = spanOf(cell[1], 'rowspan') - 1;
      for (let i = 0; i < columns && cells.length < MAX_TABLE_COLUMNS; i++) {
        if (below > 0) carried[cells.length] = { text, rows: below };
        cells.push(text);
      }
      if (cells.length >= MAX_TABLE_COLUMNS) break;
    }
    fillCarried();
    if (cells.some((cell) => cell.length > 0)) rows.push(cells);
    if (rows.length === MAX_TABLE_ROWS) break;
  }
  return rows;
}

/** A cell's rowspan or colspan, 1 when absent; capped so a bad value cannot blow up the grid. */
function spanOf(attributes: string, name: 'rowspan' | 'colspan'): number {
  const value = Number.parseInt(attributeOf(attributes, name) ?? '1', 10);
  return Number.isFinite(value) && value > 1 ? Math.min(value, name === 'colspan' ? MAX_TABLE_COLUMNS : MAX_TABLE_ROWS) : 1;
}

function algorithmLinesOf(content: string): string[] {
  const lines = [...content.matchAll(/<div\b[^>]*class="[^"]*ltx_listingline[^"]*"[^>]*>([\s\S]*?)<\/div>/gi)].map((line) => displayLine(line[1]));
  const kept = lines.length > 0 ? lines : displayText(content.replace(/<figcaption\b[\s\S]*?<\/figcaption>/i, '')).split('\n');
  return kept.filter(Boolean).slice(0, MAX_ALGORITHM_LINES);
}

/** {@link displayText} on one line: a cell or a line of pseudo-code. */
function displayLine(fragment: string): string {
  return displayText(fragment).replace(/\s+/g, ' ');
}

/** Text for a person to read: like {@link textOf}, but maths as symbols where it can be. */
function displayText(fragment: string): string {
  return textOf(fragment, prettyTex);
}

const TEX_SYMBOLS: Record<string, string> = {
  pm: '±', times: '×', cdot: '·', approx: '≈', sim: '∼', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠',
  rightarrow: '→', to: '→', leftarrow: '←', gets: '←', Rightarrow: '⇒', infty: '∞', in: '∈', mid: '|', parallel: '∥',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', tau: 'τ', phi: 'φ', omega: 'ω',
  Delta: 'Δ', Sigma: 'Σ', Omega: 'Ω', ldots: '…', dots: '…', cdots: '⋯',
};

/** `2^{13}` → `2^13`, `\mathcal{M}` → `M`, `\pm` → `±`: readable, not typeset. */
export function prettyTex(tex: string): string {
  return tex
    .replace(/\\color\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}/g, '')
    // Escaped braces are text, not grouping: set them aside while groups are unwrapped.
    .replace(/\\\{/g, '\uE000')
    .replace(/\\\}/g, '\uE001')
    .replace(/\\[,;:!]/g, ' ')
    .replace(/\\(?:mathcal|mathbf|mathrm|mathit|mathsf|mathtt|mathbb|text|textbf|textit|texttt|operatorname|boldsymbol)\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\([%&_#])/g, '$1')
    .replace(/\\([a-zA-Z]+)/g, (whole, name: string) => TEX_SYMBOLS[name] ?? (/^(?:left|right|big|Big|bigl|bigr|displaystyle|quad|qquad)$/.test(name) ? '' : whole))
    .replace(/\{([^{}]*)\}/g, '$1')
    .replace(/\{([^{}]*)\}/g, '$1')
    .replace(/\{([^{}]*)\}/g, '$1')
    .replace(/\uE000/g, '{')
    .replace(/\uE001/g, '}')
    .replace(/\s+/g, ' ')
    .trim();
}

function authorsOf(body: string): string[] {
  const names = [...body.matchAll(/<span\b[^>]*class="[^"]*ltx_personname[^"]*"[^>]*>([\s\S]*?)<\/span>/gi)]
    // A personname often carries the affiliation and email after a line break;
    // the name is the first line.
    .map((match) => textOf(match[1].split(/<br\b[^>]*>/i)[0]))
    .map((name) => name.replace(/[†‡*∗]+/g, '').replace(/\s+/g, ' ').trim())
    .filter((name) => name.length > 0 && name.length < 120);

  return [...new Set(names)];
}

function abstractOf(body: string): string {
  const region = regionOfClass(body, 'ltx_abstract');
  if (!region) return '';
  return textOf(region.replace(/<h6\b[\s\S]*?<\/h6>/i, ''));
}

/**
 * A repository the paper points to about itself.
 *
 * Only the front matter is searched — title, authors, abstract and whatever
 * precedes the first section — because a GitHub link in the body is far more
 * often someone else's work being cited.
 */
function codeUrlOf(body: string): string | null {
  const firstSection = body.search(/<section\b[^>]*class="[^"]*ltx_section/i);
  const front = firstSection === -1 ? body : body.slice(0, firstSection);

  for (const match of front.matchAll(/href="(https?:\/\/(?:www\.)?(?:github\.com|gitlab\.com|huggingface\.co)\/[^"#?\s]+)"/gi)) {
    const url = decodeEntities(match[1]).replace(/[.)]+$/, '');
    if (/github\.com\/arXiv\//i.test(url)) continue;
    // A repository has an owner and a name.
    if (new URL(url).pathname.split('/').filter(Boolean).length >= 2) return url;
  }

  return null;
}

/** The element whose class list contains `className`, up to its matching close. */
function regionOfClass(body: string, className: string): string | null {
  const open = new RegExp(`<(div|section)\\b[^>]*class="[^"]*\\b${className}\\b[^"]*"[^>]*>`, 'i').exec(body);
  if (!open) return null;

  const tag = open[1].toLowerCase();
  const tags = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
  tags.lastIndex = open.index + open[0].length;

  let depth = 1;
  for (let match = tags.exec(body); match; match = tags.exec(body)) {
    depth += match[1] ? -1 : 1;
    if (depth === 0) return body.slice(open.index + open[0].length, match.index);
  }

  return body.slice(open.index + open[0].length);
}

/** Removes markup that never carries prose. */
function stripNoise(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|nav|header|footer|button)\b[\s\S]*?<\/\1>/gi, ' ');
}

/** Stands in for the ` | ` between table cells until each line is trimmed. */
const CELL_SEPARATOR = '\uE002';
const TRAILING_CELL_SEPARATOR = /\s*\uE002$/;

/**
 * Plain text from a fragment of LaTeXML.
 *
 * Maths keeps its LaTeX source from `alttext`, which a model reads well and
 * which MathML's flattened text content mangles. Tables are kept as rows of
 * cells separated by " | ": results often live only in a table, and a model
 * that cannot see them cannot report them.
 */
export function textOf(fragment: string, mathAs: (tex: string) => string = (tex) => tex): string {
  return decodeEntities(
    fragment
      .replace(/<math\b([^>]*)>[\s\S]*?<\/math>/gi, (_, attributes: string) => {
        const tex = attributeOf(attributes, 'alttext');
        return tex ? ` ${mathAs(decodeEntities(tex))} ` : ' ';
      })
      // A placeholder, so only the separator added here is trimmed from a row's end, never a `|` of the text (`|V|`).
      .replace(/<\/t[dh]>/gi, ` ${CELL_SEPARATOR} `)
      .replace(/<img\b[^>]*>/gi, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/figcaption|\/blockquote|\/tr)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .split('\n')
    .map((line) =>
      line
        .replace(/[ \t ]+/g, ' ')
        .trim()
        .replace(TRAILING_CELL_SEPARATOR, '')
        .replaceAll(CELL_SEPARATOR, '|'),
    )
    .filter((line, index, lines) => line.length > 0 || (index > 0 && lines[index - 1].length > 0))
    .join('\n')
    .trim();
}

function attributeOf(attributes: string, name: string): string | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attributes);
  return match ? match[1] : null;
}

function firstMatch(text: string, pattern: RegExp): string {
  return pattern.exec(text)?.[1] ?? '';
}

function indexOrEnd(text: string, pattern: RegExp): number {
  const index = text.search(pattern);
  return index === -1 ? text.length : index;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
    if (code[0] === '#') {
      const point = code[1].toLowerCase() === 'x' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? entity;
  });
}
