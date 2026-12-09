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
    sections: sectionsOf(body),
    codeUrl: codeUrlOf(body),
  };
}

function sectionsOf(body: string): ParsedSection[] {
  const boundaries: Array<{ index: number; id: string | null; level: number }> = [];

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

/**
 * Plain text from a fragment of LaTeXML.
 *
 * Maths keeps its LaTeX source from `alttext`, which a model reads well and
 * which MathML's flattened text content mangles. Tables are kept as rows of
 * cells separated by " | ": results often live only in a table, and a model
 * that cannot see them cannot report them.
 */
export function textOf(fragment: string): string {
  return decodeEntities(
    fragment
      .replace(/<math\b([^>]*)>[\s\S]*?<\/math>/gi, (_, attributes: string) => {
        const tex = attributeOf(attributes, 'alttext');
        return tex ? ` ${decodeEntities(tex)} ` : ' ';
      })
      .replace(/<\/t[dh]>/gi, ' | ')
      .replace(/<img\b[^>]*>/gi, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/figcaption|\/blockquote|\/tr)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim().replace(/\s*\|$/, ''))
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
