import type { PdfSelection } from '../../../shared/domain/contentSource';
import { ContentUnavailableError } from '../../../shared/domain/errors';
import type { GroundingSource } from '../../../shared/domain/groundingSource';
import {
  hasTextLayer,
  pagesInRange,
  pagesToText,
  singlePage,
  type DocumentPage,
} from '../../../shared/domain/page';
import { briefingScript, type PaperBrief } from '../../../shared/domain/paperBrief';
import { READ_MODE_ACTION, isSummaryMode, type ReadMode } from '../../../shared/domain/readMode';
import { formatTimestamp } from '../../../shared/domain/videoNotes';
import type { VideoDetailChoice, VideoProgress } from '../../../shared/domain/videoJobs';
import type { OpenVideo } from '../../domain/videoDocument';
import type { ContentGateway, RetrievedContent } from '../ports/contentGateway';
import type { PdfSource } from '../ports/pdfSource';
import type { StatusChannel } from '../ports/statusChannel';

/**
 * The most text worth putting in a single summarisation request.
 *
 * Well inside the model's context window; the point is not the ceiling but
 * avoiding one gigantic call for a document that should be summarised in
 * batches. Roughly a 400-page book's worth of characters.
 */
const MAX_SINGLE_CALL_CHARACTERS = 200_000;

export type LoadContentCommand =
  | { kind: 'url'; url: string; readMode: ReadMode }
  | { kind: 'text'; text: string; readMode: ReadMode }
  | {
      kind: 'video';
      url: string;
      goal?: string;
      detail?: VideoDetailChoice;
      refresh?: boolean;
      onProgress?: (progress: VideoProgress) => void;
      /** False once the reader has moved on; status updates then stop. */
      isCurrent?: () => boolean;
    }
  | { kind: 'pdf'; source: PdfSource; readMode: ReadMode; selection: PdfSelection }
  | { kind: 'paper'; input: string };

export interface LoadedContent {
  text: string;
  sources: GroundingSource[];
  videoSource: GroundingSource | null;
  /** Set for a video: its notes with times, and what is known about it. */
  video: OpenVideo | null;
  /**
   * The document as pages. Sources without real pages collapse to one, so
   * everything downstream can cite a page without knowing the source kind.
   */
  pages: DocumentPage[];
  /** The layered brief, when the source was a research paper. */
  paper: PaperBrief | null;
}

/**
 * Turns whatever the reader supplied into text worth narrating.
 *
 * One entry point for four source kinds keeps the branching in a single place
 * instead of scattered through the view, and lets the UI stay unaware of which
 * endpoint backs which tab.
 */
export class LoadContentUseCase {
  constructor(
    private readonly gateway: ContentGateway,
    private readonly status: StatusChannel,
  ) {}

  async execute(command: LoadContentCommand): Promise<LoadedContent> {
    this.status.publish(describeWork(command));

    const retrieved = await this.retrieve(command);

    if (!retrieved.text.trim()) {
      throw new ContentUnavailableError('The extracted content is empty.');
    }

    return {
      text: retrieved.text,
      sources: retrieved.sources ?? [],
      videoSource: retrieved.videoSource ?? null,
      video: retrieved.video ?? null,
      pages: retrieved.pages ?? singlePage(retrieved.text),
      paper: retrieved.paper ?? null,
    };
  }

  /**
   * Prefers the PDF's own text layer, and only sends bytes to the model when
   * there isn't one.
   *
   * Reading the text locally is better on every axis available: a page range
   * becomes an exact slice instead of an instruction the model may ignore,
   * "full" needs no model call at all, and nothing is truncated on the way.
   *
   * Two cases still need the model. A scanned PDF has no text to extract, and
   * a chapter range cannot be resolved from a text layer — chapters are a
   * structure pdf.js does not report — so both fall back to sending bytes.
   */
  private async retrievePdf(command: Extract<LoadContentCommand, { kind: 'pdf' }>) {
    const needsModelForStructure = command.selection.mode === 'chapters';

    if (!needsModelForStructure) {
      this.status.publish('Reading PDF...');
      const pages = await command.source.readPages();

      if (hasTextLayer(pages)) {
        const selected =
          command.selection.mode === 'pages'
            ? pagesInRange(pages, command.selection.start, command.selection.end)
            : pages;

        const text = pagesToText(selected);

        // Reading needs no model at all, so it has no size limit: this is the
        // path where a whole book works.
        if (!isSummaryMode(command.readMode)) return { text, sources: [], pages: selected };

        // Summarising does need a model, and `summarizeText` sends the text in
        // one request with no truncation anywhere behind it. A book's worth of
        // characters would be a single enormous call, so anything past what one
        // call should carry goes to the model as bytes instead — the same route
        // this took before pages existed. Summarising an arbitrarily long
        // document properly means map-reduce over `batchPages`, which is the
        // next milestone; until then this must not silently get worse.
        if (text.length <= MAX_SINGLE_CALL_CHARACTERS) {
          this.status.publish(`${READ_MODE_ACTION[command.readMode]} PDF...`);
          const summary = await this.gateway.summarizeText(text, command.readMode);
          return { ...summary, pages: singlePage(summary.text) };
        }
      }
    }

    this.status.publish('Downloading PDF...');
    const base64Data = await command.source.readAsBase64();
    this.status.publish(`${READ_MODE_ACTION[command.readMode]} PDF...`);
    return this.gateway.extractPdf(base64Data, command.readMode, command.selection);
  }

  /**
   * A paper arrives as a brief, not as text. What is narrated by default is
   * the briefing layer; the view offers the others one at a time.
   */
  private async retrievePaper(input: string): Promise<RetrievedContent> {
    const paper = await this.gateway.briefPaper(input);
    return {
      text: briefingScript(paper, 'briefing'),
      sources: [{ uri: paper.paper.absUrl, title: paper.paper.title }],
      paper,
    };
  }

  private async retrieve(command: LoadContentCommand): Promise<RetrievedContent> {
    switch (command.kind) {
      case 'url':
        return this.gateway.fetchArticle(command.url, command.readMode);

      case 'video':
        return this.gateway.analyzeVideo(command.url, {
          goal: command.goal,
          detail: command.detail,
          refresh: command.refresh,
          onProgress: (progress) => {
            if (command.isCurrent?.() === false) return;
            this.status.publish(describeVideoProgress(progress));
            command.onProgress?.(progress);
          },
        });

      case 'text':
        // "Full" needs no model call — the reader already gave us the text.
        return isSummaryMode(command.readMode)
          ? this.gateway.summarizeText(command.text, command.readMode)
          : { text: command.text, sources: [] };

      case 'pdf':
        return this.retrievePdf(command);

      case 'paper':
        return this.retrievePaper(command.input);
    }
  }
}

function describeWork(command: LoadContentCommand): string {
  switch (command.kind) {
    case 'url':
      return `${READ_MODE_ACTION[command.readMode]} article...`;
    case 'video':
      return command.refresh ? 'Analyzing the video again...' : 'Analyzing video...';
    case 'pdf':
      return `${READ_MODE_ACTION[command.readMode]} PDF...`;
    case 'paper':
      return 'Reading the paper and writing your brief...';
    case 'text':
      return command.readMode === 'full' ? 'Preparing text...' : `${READ_MODE_ACTION[command.readMode]} text...`;
  }
}

/** "Analyzing 30:00–55:00… (2 of 5 parts done)" for a long video; the plain message otherwise. */
export function describeVideoProgress(progress: VideoProgress): string {
  const { chunks } = progress;
  if (chunks.length <= 1) return 'Analyzing video...';
  const withHours = (progress.durationSeconds ?? 0) >= 3600;
  const done = chunks.filter((chunk) => chunk.state === 'done').length;
  const running = chunks.find((chunk) => chunk.state === 'running');
  const where = running
    ? `Analyzing ${formatTimestamp(running.start, withHours)}–${formatTimestamp(running.end, withHours)}... `
    : 'Analyzing video... ';
  return `${where}(${done} of ${chunks.length} parts done)`;
}
