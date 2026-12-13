import { ENTIRE_PDF, type PdfSelection } from '../../../shared/domain/contentSource';
import { ContentUnavailableError, ValidationError } from '../../../shared/domain/errors';
import type { ReadMode } from '../../../shared/domain/readMode';
import { contentDocument, hasReadableText, type ContentDocument } from '../../domain/contentDocument';
import { isRefusal, pdfPrompt } from '../../domain/prompts';
import type { ContentAnalyzer } from '../ports/contentAnalyzer';
import type { Logger } from '../ports/logger';
import type { ProcessedContentCache } from '../ports/processedContentCache';
import { cachedResult, contentHash } from '../processedCache';

/** Bump when the PDF prompt changes, so old results are not served. */
export const PDF_CACHE_VERSION = 1;

export const PDF_MIME_TYPE = 'application/pdf';

export interface ReadPdfCommand {
  /** base64-encoded PDF bytes. */
  fileData: string;
  readMode: ReadMode;
  selection?: PdfSelection;
}

/** Extract or summarise a PDF, optionally narrowed to a page/chapter range. */
export class ReadPdfUseCase {
  constructor(
    private readonly analyzer: ContentAnalyzer,
    private readonly cache?: ProcessedContentCache,
    private readonly logger?: Logger,
  ) {}

  async execute({ fileData, readMode, selection = ENTIRE_PDF }: ReadPdfCommand): Promise<ContentDocument> {
    if (!fileData) throw new ValidationError('PDF data is required');

    // Keyed by the bytes, so the same PDF is found whether it came from a
    // link or from disk, and a PDF changed at the same address is not.
    const range = selection.mode === 'all' ? 'all' : `${selection.mode}:${selection.start}-${selection.end}`;
    return cachedResult(
      this.cache,
      this.logger,
      { kind: 'pdf', key: `v${PDF_CACHE_VERSION}|${readMode}|${range}|${contentHash(fileData)}` },
      () => this.read(fileData, readMode, selection),
    );
  }

  private async read(fileData: string, readMode: ReadMode, selection: PdfSelection): Promise<ContentDocument> {

    const { text } = await this.analyzer.analyze({
      prompt: pdfPrompt(readMode, selection),
      attachments: [{ mimeType: PDF_MIME_TYPE, data: fileData }],
    });

    const document = contentDocument(text);

    if (!hasReadableText(document) || isRefusal(document.text)) {
      throw new ContentUnavailableError(
        'The AI could not extract content from the PDF. The file might be corrupted, password-protected, or contain only images without OCR data.',
      );
    }

    return document;
  }
}
