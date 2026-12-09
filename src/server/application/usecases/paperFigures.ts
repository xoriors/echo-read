import { parseArxivId, type ArxivId } from '../../../shared/domain/arxiv';
import { ValidationError } from '../../../shared/domain/errors';
import type { PaperFigure } from '../../../shared/domain/paperBrief';
import { parseArxivHtml } from '../../domain/arxivHtml';
import type { PaperSource } from '../ports/paperSource';
import { figuresFrom } from './briefPaper';

/**
 * The figures, tables and algorithms of one paper version.
 *
 * New briefs carry them; this serves briefs written before they did. A paper
 * with no HTML rendering has none to give, which is an empty list, not an error.
 */
export class PaperFiguresUseCase {
  constructor(private readonly papers: PaperSource) {}

  async execute({ paper: input }: { paper: string }): Promise<PaperFigure[]> {
    const requested = parseArxivId(input ?? '');
    if (!requested) throw new ValidationError('That is not an arXiv paper id.');

    const html = await this.papers.html(requested);
    if (!html) return [];
    const paper: ArxivId = { id: requested.id, version: requested.version ?? html.version };
    return figuresFrom(paper, parseArxivHtml(html.html));
  }
}
