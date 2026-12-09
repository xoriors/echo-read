import { arxivLinks, parseArxivId, type ArxivId } from '../../../shared/domain/arxiv';
import { ValidationError } from '../../../shared/domain/errors';
import type { PaperFigure } from '../../../shared/domain/paperBrief';
import { baseHrefOf, parseArxivFigures, type ParsedFigure } from '../../domain/arxivHtml';
import type { PaperHtml, PaperSource } from '../ports/paperSource';

/**
 * The figures, tables and algorithms of one paper version, read from its
 * HTML rendering.
 *
 * They are not stored with the brief: they need no model, the paper source
 * caches the page the brief was just written from, and keeping them out of
 * stored briefs keeps the library small. A paper with no HTML rendering has
 * none to give, which is an empty list, not an error.
 */
export class PaperFiguresUseCase {
  constructor(private readonly papers: PaperSource) {}

  async execute({ paper: input }: { paper: string }): Promise<PaperFigure[]> {
    const requested = parseArxivId(input);
    if (!requested) throw new ValidationError('That is not an arXiv paper id.');

    const html = await this.papers.html(requested);
    if (!html) return [];
    // Pinned to the version served, as the brief is.
    return figuresOfPage({ id: requested.id, version: requested.version ?? html.version }, html);
  }
}

/** Every figure of a fetched page, with links and images resolved against it. */
export function figuresOfPage(paper: ArxivId, html: PaperHtml): PaperFigure[] {
  const pageUrl = documentBase(html.url ?? arxivLinks.html(paper), baseHrefOf(html.html));
  return parseArxivFigures(html.html).map((figure) => toPaperFigure(paper, pageUrl, figure));
}

/** What the page's relative links resolve against: its `<base href>` when it has one, else where it was served. */
function documentBase(servedFrom: string, baseHref: string | null): string {
  if (!baseHref) return servedFrom;
  try {
    return new URL(baseHref, servedFrom).href;
  } catch {
    return servedFrom;
  }
}

/** Links into the paper, and images resolved against the page as a browser would. */
export function toPaperFigure(paper: ArxivId, pageUrl: string, figure: ParsedFigure): PaperFigure {
  return {
    id: figure.id,
    kind: figure.kind,
    label: figure.label,
    caption: figure.caption,
    sectionId: figure.sectionId,
    url: arxivLinks.section(paper, figure.id),
    // Two spellings of one file (`x1.png`, `./x1.png`) are one image.
    images: [...new Set(figure.sources.map((source) => arxivLinks.asset(pageUrl, source)).filter((url): url is string => url !== null))],
    rows: figure.rows,
    lines: figure.lines,
  };
}
