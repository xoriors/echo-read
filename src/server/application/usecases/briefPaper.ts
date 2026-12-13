import { arxivLinks, parseArxivId, versionedId, type ArxivId } from '../../../shared/domain/arxiv';
import { ContentUnavailableError, UpstreamError, ValidationError } from '../../../shared/domain/errors';
import type {
  BriefPoint,
  KeyTerm,
  PaperBrief,
  PaperMetadata,
  PaperSection,
  SectionNote,
} from '../../../shared/domain/paperBrief';
import type { ArxivRecord } from '../../domain/arxivAtom';
import { parseArxivHtml, type ParsedPaperHtml, type ParsedSection } from '../../domain/arxivHtml';
import { PAPER_BRIEF_RESPONSE_SCHEMA, type RawPaperBrief, type RawPoint } from '../../domain/paperBriefSchema';
import { MAX_SOURCE_CHARACTERS, paperBriefPrompt } from '../../domain/prompts';
import type { ContentAnalyzer } from '../ports/contentAnalyzer';
import type { Logger } from '../ports/logger';
import type { PaperSource } from '../ports/paperSource';
import type { ProcessedContentCache } from '../ports/processedContentCache';
import { cachedResult } from '../processedCache';

/** Bump when the brief prompt or shape changes, so old briefs are not served. */
export const PAPER_CACHE_VERSION = 1;

/**
 * A brief asked for without a version follows the latest one, which can
 * change; a pinned version never does, so it is kept for good.
 */
export const LATEST_PAPER_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The most of one section handed to the model.
 *
 * Long appendices — full prompt listings, raw trajectories — would otherwise
 * crowd out the body of the paper. The cap is generous enough that no section
 * of the paper proper is ever cut in practice.
 */
export const MAX_SECTION_CHARACTERS = 30_000;

/** Longest list kept from any field of the brief; past this it stops being brief. */
const MAX_ITEMS = 10;

export interface BriefPaperCommand {
  /** An arXiv, alphaXiv or Hugging Face Papers link, or a bare id. */
  input: string;
}

/**
 * Turns an arXiv paper into a layered brief whose citations link back to it.
 *
 * The HTML rendering is preferred because it has an outline with anchors: the
 * model is shown each section under its id, and every id it cites is checked
 * against that outline before it becomes a link. A paper arXiv could not render
 * falls back to its PDF, which gives a brief without links rather than none.
 */
export class BriefPaperUseCase {
  constructor(
    private readonly papers: PaperSource,
    private readonly analyzer: ContentAnalyzer,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
    private readonly cache?: ProcessedContentCache,
  ) {}

  async execute({ input }: BriefPaperCommand): Promise<PaperBrief> {
    const requested = parseArxivId(input ?? '');
    if (!requested) {
      throw new ValidationError(
        'That does not look like an arXiv paper. Paste a link from arxiv.org, alphaxiv.org or huggingface.co/papers, or an id like 2512.24601.',
      );
    }

    return cachedResult(
      this.cache,
      this.logger,
      {
        kind: 'paper',
        key: `v${PAPER_CACHE_VERSION}|${versionedId(requested)}`,
        ...(requested.version ? {} : { maxAgeMs: LATEST_PAPER_CACHE_MAX_AGE_MS }),
      },
      () => this.brief(requested),
    );
  }

  private async brief(requested: ArxivId): Promise<PaperBrief> {

    // The record is a nicety (date, category, latest version); the HTML is
    // the paper. Losing the first must not cost the second.
    // arXiv failing to serve the HTML is treated like having none: the PDF
    // is still worth trying, and fails loudly on its own if arXiv is down.
    const [record, html] = await Promise.all([
      this.papers.record(requested).catch(() => null),
      this.papers.html(requested).catch(() => null),
    ]);

    const parsed = html ? parseArxivHtml(html.html) : null;
    const paper: ArxivId = {
      id: requested.id,
      version: requested.version ?? html?.version ?? record?.latestVersion ?? null,
    };

    if (parsed && parsed.sections.length > 0) {
      this.logger.info('Briefing paper from HTML', { id: versionedId(paper), sections: parsed.sections.length });
      return this.fromHtml(paper, record, parsed);
    }

    if (!record && !html) {
      // Without a record there is no telling whether the paper exists, and a
      // PDF fetch for an id arXiv never issued is just a slower 404.
      const pdf = await this.papers.pdf(paper);
      if (!pdf) throw new ContentUnavailableError(`arXiv has no paper ${versionedId(paper)}.`);
      return this.fromPdf(paper, null, pdf);
    }

    this.logger.info('Briefing paper from PDF; no HTML rendering', { id: versionedId(paper) });
    const pdf = await this.papers.pdf(paper);
    if (!pdf) throw new ContentUnavailableError(`arXiv has no readable copy of ${versionedId(paper)}.`);
    return this.fromPdf(paper, record, pdf);
  }

  private async fromHtml(paper: ArxivId, record: ArxivRecord | null, parsed: ParsedPaperHtml): Promise<PaperBrief> {
    const metadata = metadataOf(paper, record, parsed, true);
    const sections = parsed.sections.map((section) => outlineEntry(paper, section));

    const raw = await this.ask({
      title: metadata.title,
      authors: metadata.authors,
      abstract: metadata.abstract,
      sectionedText: sectionedText(parsed.sections),
    });

    return this.assemble(metadata, sections, raw, 'html');
  }

  private async fromPdf(paper: ArxivId, record: ArxivRecord | null, pdf: string): Promise<PaperBrief> {
    const metadata = metadataOf(paper, record, null, false);
    const raw = await this.ask(
      { title: metadata.title, authors: metadata.authors, abstract: metadata.abstract },
      pdf,
    );
    return this.assemble(metadata, [], raw, 'pdf');
  }

  private async ask(context: Parameters<typeof paperBriefPrompt>[0], pdf?: string): Promise<RawPaperBrief> {
    const result = await this.analyzer.analyze({
      prompt: paperBriefPrompt(context),
      responseSchema: PAPER_BRIEF_RESPONSE_SCHEMA,
      attachments: pdf ? [{ mimeType: 'application/pdf', data: pdf }] : undefined,
    });

    if (result.incomplete) {
      throw new UpstreamError('The AI stopped before finishing the brief. Please try again.', 502);
    }

    try {
      return JSON.parse(result.text) as RawPaperBrief;
    } catch {
      throw new UpstreamError('The AI returned a brief that could not be read. Please try again.', 502);
    }
  }

  /**
   * Checks every citation against the outline and shapes the result.
   *
   * A schema guarantees types, not truth: the model can cite `S9` in a paper
   * with eight sections. Such ids are removed and counted, never shown as
   * links, because a link to nowhere is worse than no link.
   */
  private assemble(
    paper: PaperMetadata,
    sections: PaperSection[],
    raw: RawPaperBrief,
    readFrom: PaperBrief['readFrom'],
  ): PaperBrief {
    const known = new Set(sections.map((section) => section.id));
    let dropped = 0;

    const verify = (ids: readonly unknown[] | undefined): string[] => {
      const kept: string[] = [];
      for (const id of ids ?? []) {
        const clean = typeof id === 'string' ? id.trim() : '';
        if (!clean) continue;
        if (known.has(clean)) {
          if (!kept.includes(clean)) kept.push(clean);
        } else {
          dropped++;
        }
      }
      return kept;
    };

    const points = (list: readonly RawPoint[] | undefined): BriefPoint[] =>
      (list ?? [])
        .map((point) => ({ text: text(point?.text), sectionIds: verify(point?.sectionIds) }))
        .filter((point) => point.text.length > 0)
        .slice(0, MAX_ITEMS);

    const sectionNotes: SectionNote[] = (raw.sectionNotes ?? [])
      .map((note) => {
        const id = text(note?.sectionId);
        const heading = text(note?.heading);
        let sectionId = known.has(id) ? id : '';
        if (!sectionId) {
          // A heading the model copied faithfully is as good as its id.
          sectionId = sections.find((section) => sameTitle(section.title, heading))?.id ?? '';
          if (id && !sectionId) dropped++;
        }
        const section = sections.find((candidate) => candidate.id === sectionId);
        return {
          sectionId,
          heading: section?.title ?? heading,
          points: (note?.points ?? []).map(text).filter((point) => point.length > 0).slice(0, MAX_ITEMS),
        };
      })
      .filter((note) => note.heading && note.points.length > 0);

    const keyTerms: KeyTerm[] = (raw.keyTerms ?? [])
      .map((term) => ({
        term: text(term?.term),
        definition: text(term?.definition),
        sectionId: verify([term?.sectionId])[0] ?? null,
      }))
      .filter((term) => term.term && term.definition)
      .slice(0, MAX_ITEMS);

    const tldr = text(raw.tldr);
    const summary = text(raw.summary);
    if (!tldr || !summary) {
      throw new UpstreamError('The AI returned an empty brief. Please try again.', 502);
    }

    return {
      paper,
      sections,
      tldr,
      summary,
      sectionNotes,
      lessons: points(raw.lessons),
      practical: points(raw.practical),
      limitations: points(raw.limitations),
      openQuestions: points(raw.openQuestions),
      keyTerms,
      readFrom,
      droppedCitations: dropped,
      generatedAt: this.now().toISOString(),
    };
  }
}

/**
 * The paper's text as the model sees it: each section under a marker holding
 * the id it must cite. Long sections are clipped, and the whole stops at the
 * prompt budget — appendices come last, so they are what gives way.
 */
export function sectionedText(sections: readonly ParsedSection[]): string {
  const blocks: string[] = [];
  let used = 0;

  for (const section of sections) {
    const body =
      section.text.length > MAX_SECTION_CHARACTERS
        ? `${section.text.slice(0, MAX_SECTION_CHARACTERS)}\n[…section continues; clipped]`
        : section.text;
    const block = `[${section.id}] ${[section.number, section.title].filter(Boolean).join(' ')}\n${body}`;

    if (used + block.length > MAX_SOURCE_CHARACTERS) break;
    blocks.push(block);
    used += block.length + 2;
  }

  return blocks.join('\n\n');
}

/** What is known about a paper, preferring the record when it describes this version. */
export function metadataOf(
  paper: ArxivId,
  record: ArxivRecord | null,
  parsed: ParsedPaperHtml | null,
  hasHtml: boolean,
): PaperMetadata {
  // The API record describes the latest version; its prose only fits a read
  // of that version. A pinned version that is not known to be the latest takes
  // only its own HTML's metadata, never the newer title, authors or abstract.
  const current = record && (paper.version === null || paper.version === record.latestVersion) ? record : null;
  return {
    arxivId: paper.id,
    version: paper.version,
    title: current?.title || parsed?.title || `arXiv:${versionedId(paper)}`,
    authors: current?.authors.length ? current.authors : (parsed?.authors ?? []),
    published: record?.published ?? null,
    abstract: current?.abstract || parsed?.abstract || '',
    primaryCategory: record?.primaryCategory ?? null,
    absUrl: arxivLinks.abs(paper),
    pdfUrl: arxivLinks.pdf(paper),
    htmlUrl: hasHtml ? arxivLinks.html(paper) : null,
    codeUrl: parsed?.codeUrl ?? record?.codeUrl ?? null,
  };
}

function outlineEntry(paper: ArxivId, section: ParsedSection): PaperSection {
  return {
    id: section.id,
    number: section.number,
    title: section.title,
    level: section.level,
    url: arxivLinks.section(paper, section.id),
  };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function sameTitle(left: string, right: string): boolean {
  const normalise = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const a = normalise(left);
  const b = normalise(right).replace(/^(?:appendix )?[a-z]?\d+(?: \d+)* /, '');
  return a.length > 0 && (a === normalise(right) || a === b);
}
