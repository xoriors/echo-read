import { decodeEntities } from './arxivHtml';

/**
 * Papers as the arXiv API (`export.arxiv.org/api/query`) describes them. It
 * answers in Atom, one `<entry>` per paper; only the fields EchoRead shows are
 * read.
 */
export interface ArxivRecord {
  /** Bare id, without a version. */
  arxivId: string;
  title: string;
  authors: string[];
  abstract: string;
  published: string | null;
  primaryCategory: string | null;
  categories: string[];
  /** The latest version, from the entry's id (`…/abs/2512.24601v3`). */
  latestVersion: number | null;
  /** A repository the authors name in their comment or abstract ("Code: github.com/…"). */
  codeUrl: string | null;
}

/** Every paper in a feed, in feed order. Error entries are skipped. */
export function parseArxivEntries(xml: string): ArxivRecord[] {
  const records: ArxivRecord[] = [];

  for (const [, entry] of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
    const id = textIn(entry, 'id');
    const title = textIn(entry, 'title');
    if (!title || /\/api\/errors/i.test(id) || title.toLowerCase() === 'error') continue;

    const match = /\/abs\/(.+?)(?:v(\d+))?$/.exec(id);
    if (!match) continue;

    records.push({
      arxivId: match[1],
      title,
      authors: [...entry.matchAll(/<author\b[^>]*>[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi)].map(
        (author) => clean(author[1]),
      ),
      abstract: textIn(entry, 'summary'),
      published: textIn(entry, 'published') || null,
      primaryCategory: /<arxiv:primary_category\b[^>]*\bterm="([^"]+)"/i.exec(entry)?.[1] ?? null,
      categories: [...entry.matchAll(/<category\b[^>]*\bterm="([^"]+)"/gi)].map((category) => category[1]),
      latestVersion: match[2] ? Number.parseInt(match[2], 10) : null,
      codeUrl: codeUrlIn(`${textIn(entry, 'arxiv:comment')} ${textIn(entry, 'summary')}`),
    });
  }

  return records;
}

/** `null` when the feed holds no paper — arXiv answers an unknown id with an empty feed or an error entry. */
export function parseArxivAtom(xml: string): ArxivRecord | null {
  return parseArxivEntries(xml)[0] ?? null;
}

function codeUrlIn(text: string): string | null {
  const match = /https?:\/\/(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+/i.exec(text);
  return match ? match[0].replace(/[.,;)]+$/, '') : null;
}

function textIn(xml: string, tag: string): string {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(xml);
  return match ? clean(match[1]) : '';
}

function clean(text: string): string {
  return decodeEntities(text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).replace(/\s+/g, ' ').trim();
}
