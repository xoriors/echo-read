import { decodeEntities } from './arxivHtml';

/**
 * A paper's record from the arXiv API (`export.arxiv.org/api/query`), which
 * answers in Atom. Only the fields a brief shows are read.
 */
export interface ArxivRecord {
  title: string;
  authors: string[];
  abstract: string;
  published: string | null;
  primaryCategory: string | null;
  /** The latest version, from the entry's id (`…/abs/2512.24601v3`). */
  latestVersion: number | null;
}

/** `null` when the feed holds no paper — arXiv answers an unknown id with an empty feed or an error entry. */
export function parseArxivAtom(xml: string): ArxivRecord | null {
  const entry = /<entry\b[^>]*>([\s\S]*?)<\/entry>/i.exec(xml)?.[1];
  if (!entry) return null;

  const id = textIn(entry, 'id');
  const title = textIn(entry, 'title');
  if (!title || /\/api\/errors/i.test(id) || title.toLowerCase() === 'error') return null;

  const version = /v(\d+)\s*$/.exec(id)?.[1];

  return {
    title,
    authors: [...entry.matchAll(/<author\b[^>]*>[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi)].map(
      (match) => clean(match[1]),
    ),
    abstract: textIn(entry, 'summary'),
    published: textIn(entry, 'published') || null,
    primaryCategory: /<arxiv:primary_category\b[^>]*\bterm="([^"]+)"/i.exec(entry)?.[1] ?? null,
    latestVersion: version ? Number.parseInt(version, 10) : null,
  };
}

function textIn(xml: string, tag: string): string {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(xml);
  return match ? clean(match[1]) : '';
}

function clean(text: string): string {
  return decodeEntities(text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).replace(/\s+/g, ' ').trim();
}
