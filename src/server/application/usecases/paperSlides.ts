import { parseArxivId, versionedId, type ArxivId } from '../../../shared/domain/arxiv';
import { ContentUnavailableError, UpstreamError, ValidationError } from '../../../shared/domain/errors';
import type { PaperDeck } from '../../../shared/domain/paperSlides';
import { parseArxivHtml } from '../../domain/arxivHtml';
import { PAPER_SLIDES_RESPONSE_SCHEMA, deckFrom, paperSlidesPrompt, type RawPaperDeck } from '../../domain/paperSlides';
import type { ContentAnalyzer } from '../ports/contentAnalyzer';
import type { Logger } from '../ports/logger';
import type { PaperSource } from '../ports/paperSource';
import { metadataOf, sectionedText } from './briefPaper';
import { figuresOfPage } from './paperFigures';

/**
 * Makes a narrated deck of one paper version, and a plain-English note for
 * each of its figures.
 *
 * Read from the same page as the brief (the paper source caches it), with the
 * figures listed so the model can put the paper's own pictures on its cards.
 * Section ids and figure ids are checked, as the brief's citations are.
 */
export class PaperSlidesUseCase {
  constructor(
    private readonly papers: PaperSource,
    private readonly analyzer: ContentAnalyzer,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute({ paper: input }: { paper: string }): Promise<PaperDeck> {
    const requested = parseArxivId(input);
    if (!requested) throw new ValidationError('That is not an arXiv paper id.');

    const [record, html] = await Promise.all([
      this.papers.record(requested).catch(() => null),
      this.papers.html(requested).catch(() => null),
    ]);
    const parsed = html ? parseArxivHtml(html.html) : null;
    // Resolved as the brief resolves it, so both read the same version.
    const paper: ArxivId = { id: requested.id, version: requested.version ?? html?.version ?? record?.latestVersion ?? null };
    const readable = parsed && parsed.sections.length > 0 ? parsed : null;
    const { title, authors, abstract } = metadataOf(paper, record, parsed, readable !== null);
    const figures = html ? figuresOfPage(paper, html) : [];

    const pdf = readable ? null : await this.papers.pdf(paper);
    if (!readable && !pdf) throw new ContentUnavailableError(`arXiv has no readable copy of ${versionedId(paper)}.`);

    const result = await this.analyzer.analyze({
      prompt: paperSlidesPrompt({
        title,
        authors,
        abstract,
        sectionedText: readable ? sectionedText(readable.sections) : undefined,
        figures,
      }),
      responseSchema: PAPER_SLIDES_RESPONSE_SCHEMA,
      attachments: pdf ? [{ mimeType: 'application/pdf', data: pdf }] : undefined,
    });
    if (result.incomplete) throw new UpstreamError('The AI stopped before finishing the slides. Please try again.', 502);

    let raw: RawPaperDeck;
    try {
      raw = JSON.parse(result.text) as RawPaperDeck;
    } catch {
      throw new UpstreamError('The AI returned slides that could not be read. Please try again.', 502);
    }

    const known = new Set(readable?.sections.map((section) => section.id) ?? []);
    const deck = deckFrom(raw, figures, known);
    if (deck.slides.length < 2) throw new UpstreamError('The AI returned too few slides. Please try again.', 502);
    this.logger.info('Made a paper deck', { paper: versionedId(paper), slides: deck.slides.length, notes: Object.keys(deck.figureNotes).length });

    return { ...deck, madeAt: this.now().toISOString() };
  }
}
