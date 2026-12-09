import type { AskPaperRequest } from '../../../shared/contracts/api';
import { parseArxivId, versionedId, type ArxivId } from '../../../shared/domain/arxiv';
import { ContentUnavailableError, UpstreamError, ValidationError } from '../../../shared/domain/errors';
import {
  MAX_CHAT_HISTORY_TURNS,
  MAX_QUESTION_CHARACTERS,
  keepKnownCitations,
  questionFor,
  type PaperChatTurn,
} from '../../../shared/domain/paperChat';
import { parseArxivHtml } from '../../domain/arxivHtml';
import { PAPER_CHAT_RESPONSE_SCHEMA, diagramFrom, paperChatPrompt, type RawPaperChatAnswer } from '../../domain/paperChat';
import type { ContentAnalyzer } from '../ports/contentAnalyzer';
import type { Logger } from '../ports/logger';
import type { PaperSource } from '../ports/paperSource';
import { metadataOf, sectionedText } from './briefPaper';

export type AskPaperCommand = AskPaperRequest;

/**
 * The paper as a question is asked of it: its text with section markers, or,
 * when arXiv has no HTML rendering, the version whose PDF is attached.
 */
interface LoadedPaper {
  title: string;
  authors: string[];
  abstract: string;
  sectionedText?: string;
  pdfOf?: ArxivId;
  /** Section ids an answer may cite. */
  sectionIds: Set<string>;
  loadedAt: number;
}

/** Longest any one earlier turn may be when sent back as context. */
const MAX_HISTORY_TURN_CHARACTERS = 4_000;

/**
 * Parsed papers kept between questions: a conversation asks many in a row.
 * Only text is kept here; the paper source keeps the last few PDFs.
 */
const CACHE_SIZE = 8;
const CACHE_TTL_MS = 60 * 60 * 1_000;

/**
 * Answers a question about one paper, grounded in its full text.
 *
 * The paper is fetched once and kept for an hour, so a conversation does not
 * fetch it again for every question. Citations in the answer are checked
 * against the paper's outline, as the brief's are, and unknown ones removed.
 */
export class AskPaperUseCase {
  private readonly cache = new Map<string, LoadedPaper>();

  constructor(
    private readonly papers: PaperSource,
    private readonly analyzer: ContentAnalyzer,
    private readonly logger: Logger,
    /** Serves "Think harder"; the usual analyzer when none is configured. */
    private readonly deepAnalyzer: ContentAnalyzer = analyzer,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute({ paper: input, question: asked, action, history, deep = false }: AskPaperCommand): Promise<PaperChatTurn> {
    const paper = parseArxivId(input ?? '');
    if (!paper) throw new ValidationError('That is not an arXiv paper id.');

    const question = questionFor(asked ?? '', action);
    if (!question) throw new ValidationError('Ask a question about the paper.');
    if (question.length > MAX_QUESTION_CHARACTERS) {
      throw new ValidationError(`Keep a question under ${MAX_QUESTION_CHARACTERS} characters.`);
    }

    const loaded = await this.load(paper);
    const pdf = loaded.pdfOf ? await this.papers.pdf(loaded.pdfOf) : null;
    if (loaded.pdfOf && !pdf) throw new ContentUnavailableError(`arXiv has no readable copy of ${versionedId(loaded.pdfOf)}.`);
    // The deep analyzer is configured at high effort; nothing to override here.
    const result = await (deep ? this.deepAnalyzer : this.analyzer).analyze({
      prompt: paperChatPrompt({
        title: loaded.title,
        authors: loaded.authors,
        abstract: loaded.abstract,
        sectionedText: loaded.sectionedText,
        history: trimHistory(history),
        question,
        action,
      }),
      responseSchema: PAPER_CHAT_RESPONSE_SCHEMA,
      attachments: pdf ? [{ mimeType: 'application/pdf', data: pdf }] : undefined,
    });

    if (result.incomplete) throw new UpstreamError('The AI stopped before finishing its answer. Please try again.', 502);

    let raw: RawPaperChatAnswer;
    try {
      raw = JSON.parse(result.text) as RawPaperChatAnswer;
    } catch {
      throw new UpstreamError('The AI returned an answer that could not be read. Please try again.', 502);
    }

    const answer = typeof raw.answer === 'string' ? raw.answer.trim() : '';
    if (!answer) throw new UpstreamError('The AI returned an empty answer. Please try again.', 502);

    const { text, dropped } = keepKnownCitations(answer, loaded.sectionIds);
    if (dropped > 0) this.logger.info('Dropped unknown citations from an answer', { paper: input, dropped });

    return {
      role: 'assistant',
      text,
      diagram: diagramFrom(raw.diagramTitle, raw.diagramMermaid),
      followUps: Array.isArray(raw.followUps)
        ? raw.followUps.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()).slice(0, 3)
        : [],
      ...(deep ? { deep: true } : {}),
      at: this.now().toISOString(),
    };
  }

  private async load(paper: ArxivId): Promise<LoadedPaper> {
    const key = versionedId(paper);
    const cached = this.cache.get(key);
    if (cached && this.now().getTime() - cached.loadedAt < CACHE_TTL_MS) {
      // Re-inserted so the map's order stays least-recently-used first.
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }

    const loaded = await this.fetch(paper);
    // Only a paper read from its HTML is kept. Falling back to the PDF may
    // mean arXiv refused the HTML for a moment, and remembering that would
    // answer without citations for an hour after arXiv recovers. The PDF
    // itself is still cached by the paper source.
    if (!loaded.sectionedText) return loaded;
    this.cache.delete(key);
    this.cache.set(key, loaded);
    while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value as string);
    return loaded;
  }

  private async fetch(requested: ArxivId): Promise<LoadedPaper> {
    const [record, html] = await Promise.all([
      this.papers.record(requested).catch(() => null),
      this.papers.html(requested).catch(() => null),
    ]);
    const parsed = html ? parseArxivHtml(html.html) : null;
    // Resolved as the brief resolves it, so both read the same version.
    const paper: ArxivId = { id: requested.id, version: requested.version ?? html?.version ?? record?.latestVersion ?? null };
    const readable = parsed && parsed.sections.length > 0 ? parsed : null;
    const { title, authors, abstract } = metadataOf(paper, record, parsed, readable !== null);
    const loaded = { title, authors, abstract, loadedAt: this.now().getTime() };

    if (readable) {
      return {
        ...loaded,
        sectionedText: sectionedText(readable.sections),
        sectionIds: new Set(readable.sections.map((section) => section.id)),
      };
    }
    return { ...loaded, pdfOf: paper, sectionIds: new Set() };
  }
}

function trimHistory(history: AskPaperCommand['history']): AskPaperCommand['history'] {
  return (Array.isArray(history) ? history : [])
    .filter((turn) => (turn?.role === 'user' || turn?.role === 'assistant') && typeof turn.text === 'string')
    .slice(-MAX_CHAT_HISTORY_TURNS)
    .map((turn) => ({
      role: turn.role,
      text: turn.text.length > MAX_HISTORY_TURN_CHARACTERS ? `${turn.text.slice(0, MAX_HISTORY_TURN_CHARACTERS)} […]` : turn.text,
    }));
}
