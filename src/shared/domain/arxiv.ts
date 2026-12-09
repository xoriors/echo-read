/**
 * arXiv identifiers, and the addresses built from them.
 *
 * A reader pastes whatever they have: the abstract page, the PDF, the HTML
 * rendering, a mirror such as alphaXiv or Hugging Face Papers, or just the id.
 * All of them name the same paper, so the first thing either hexagon does is
 * reduce the input to an {@link ArxivId} and build every link from that.
 */
export interface ArxivId {
  /** `2512.24601`, or an old-style id such as `hep-th/9901001`. */
  id: string;
  /** The `N` of `vN`, when the reader pinned a version. */
  version: number | null;
}

/** New-style ids, since April 2007: `YYMM.NNNN` or `YYMM.NNNNN`. */
const NEW_STYLE = /(\d{4}\.\d{4,5})(?:v(\d+))?/;

/** Old-style ids: `archive[.SUBJ]/YYMMNNN`. */
const OLD_STYLE = /([a-z][a-z-]*(?:\.[A-Z]{2})?\/\d{7})(?:v(\d+))?/;

/** Hosts whose paper pages carry an arXiv id in the path. */
const PAPER_HOSTS = [
  'arxiv.org',
  'export.arxiv.org',
  'alphaxiv.org',
  'huggingface.co',
  'ar5iv.labs.arxiv.org',
  'ar5iv.org',
];

/**
 * Reads an arXiv id out of a link or a bare id, or returns `null`.
 *
 * Links are accepted only from hosts known to key their pages by arXiv id, so
 * an arbitrary URL that happens to contain digits shaped like an id is not
 * mistaken for a paper.
 */
export function parseArxivId(input: string): ArxivId | null {
  const raw = input.trim();
  if (!raw) return null;

  const bare = raw.replace(/^arxiv:\s*/i, '');
  const whole = matchWhole(bare);
  if (whole) return whole;

  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }

  const host = url.hostname.replace(/^www\./, '');
  if (!PAPER_HOSTS.includes(host)) return null;

  let path: string;
  try {
    path = decodeURIComponent(url.pathname).replace(/\.pdf$/i, '');
  } catch {
    // A malformed escape is not a paper, and must not surface as a crash.
    return null;
  }
  return matchInside(path);
}

function matchWhole(text: string): ArxivId | null {
  for (const pattern of [NEW_STYLE, OLD_STYLE]) {
    const match = new RegExp(`^${pattern.source}$`).exec(text);
    if (match) return toId(match);
  }
  return null;
}

function matchInside(path: string): ArxivId | null {
  // Anchored to a path segment, so `/abs/2512.24601v3` matches and
  // `/x12512.24601` does not.
  for (const pattern of [NEW_STYLE, OLD_STYLE]) {
    const match = new RegExp(`(?:^|/)${pattern.source}(?:/|$)`).exec(path);
    if (match) return toId(match);
  }
  return null;
}

function toId(match: RegExpExecArray): ArxivId {
  return { id: match[1], version: match[2] ? Number.parseInt(match[2], 10) : null };
}

/** `2512.24601v3`, or the bare id when no version is pinned. */
export function versionedId({ id, version }: ArxivId): string {
  return version ? `${id}v${version}` : id;
}

export const arxivLinks = {
  abs: (paper: ArxivId): string => `https://arxiv.org/abs/${versionedId(paper)}`,
  pdf: (paper: ArxivId): string => `https://arxiv.org/pdf/${versionedId(paper)}`,
  html: (paper: ArxivId): string => `https://arxiv.org/html/${versionedId(paper)}`,
  /**
   * A section of the HTML rendering. Pinned to the version that was read,
   * because section numbering can change between versions.
   */
  section: (paper: ArxivId, sectionId: string): string =>
    `https://arxiv.org/html/${versionedId(paper)}#${encodeURIComponent(sectionId)}`,
  /**
   * A file the HTML rendering refers to, such as a figure's image, or null
   * for anything that is not on arxiv.org over https.
   *
   * LaTeXML writes `2512.24601v3/figures/x.png`, relative to `/html/`, and
   * older renderings write a bare `x1.png`, relative to the paper's own folder.
   */
  asset: (paper: ArxivId, src: string): string | null => {
    try {
      const base = /^[\w.-]+\.[a-z0-9]+$/i.test(src)
        ? `https://arxiv.org/html/${versionedId(paper)}/`
        : 'https://arxiv.org/html/';
      const url = new URL(src, base);
      return url.protocol === 'https:' && url.hostname === 'arxiv.org' ? url.href : null;
    } catch {
      return null;
    }
  },
};
