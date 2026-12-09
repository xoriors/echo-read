import { parseArxivId, type ArxivId } from '../../../shared/domain/arxiv';
import { ContentUnavailableError, UpstreamError, ValidationError } from '../../../shared/domain/errors';
import {
  MAX_CHAT_HISTORY_TURNS,
  MAX_QUESTION_CHARACTERS,
  keepKnownCitations,
  type PaperChatAction,
  type PaperChatTurn,
} from '../../../shared/domain/paperChat';
import { parseArxivHtml } from '../../domain/arxivHtml';
import {
  PAPER_CHAT_RESPONSE_SCHEMA,
  diagramFrom,
  paperChatPrompt,
  questionFor,
  type RawPaperChatAnswer,
} from '../../domain/paperChat';
import type { ContentAnalyzer } from '../ports/contentAnalyzer';
import type { Logger } from '../ports/logger';
import type { PaperSource } from '../ports/paperSource';
import { sectionedText } from './briefPaper';

export interface AskPaperCommand {
  /** The paper as the brief read it, e.g. `2512.24601v3`. */
  paper: string;
  question: string;
  action?: PaperChatAction;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  /** "Think harder": the deep model chain at high effort. */
  deep?: boolean;
}

/** The paper as a question is asked of it: its text with section markers, or its PDF. */
interface LoadedPaper {
  title: string;
  authors: string[];
  abstract: string;
  sectionedText?: string;
  pdf?: string;
  /** Section ids an answer may cite. */
  sectionIds: Set<string>;
  loadedAt: number;
}

/** Longest any one earlier turn may be when sent back as context. */
const MAX_HISTORY_TURN_CHARACTERS = 4_000;

/** Papers kept in memory between questions: a conversation asks many in a row. */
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
      attachments: loaded.pdf ? [{ mimeType: 'application/pdf', data: loaded.pdf }] : undefined,
      ...(deep ? { thinking: 'high' as const } : {}),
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
    const key = paper.version ? `${paper.id}v${paper.version}` : paper.id;
    const cached = this.cache.get(key);
    if (cached && this.now().getTime() - cached.loadedAt < CACHE_TTL_MS) {
      // Re-inserted so the map's order stays least-recently-used first.
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }

    const loaded = await this.fetch(paper);
    this.cache.delete(key);
    this.cache.set(key, loaded);
    while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value as string);
    return loaded;
  }

  private async fetch(paper: ArxivId): Promise<LoadedPaper> {
    const [record, html] = await Promise.all([
      this.papers.record(paper).catch(() => null),
      this.papers.html(paper).catch(() => null),
    ]);
    // The record describes the latest version; it only stands in for a pinned one that is the latest.
    const current = record && (paper.version === null || paper.version === record.latestVersion) ? record : null;
    const parsed = html ? parseArxivHtml(html.html) : null;
    const loadedAt = this.now().getTime();

    if (parsed && parsed.sections.length > 0) {
      return {
        title: current?.title || parsed.title || `arXiv:${paper.id}`,
        authors: current?.authors.length ? current.authors : parsed.authors,
        abstract: current?.abstract || parsed.abstract,
        sectionedText: sectionedText(parsed.sections),
        sectionIds: new Set(parsed.sections.map((section) => section.id)),
        loadedAt,
      };
    }

    const pdf = await this.papers.pdf(paper);
    if (!pdf) throw new ContentUnavailableError(`arXiv has no readable copy of ${paper.id}.`);
    return {
      title: current?.title || parsed?.title || `arXiv:${paper.id}`,
      authors: current?.authors ?? parsed?.authors ?? [],
      abstract: current?.abstract || parsed?.abstract || '',
      pdf,
      sectionIds: new Set(),
      loadedAt,
    };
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
