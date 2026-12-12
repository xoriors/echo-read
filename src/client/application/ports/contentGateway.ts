import type { PdfSelection } from '../../../shared/domain/contentSource';
import type { GroundingSource } from '../../../shared/domain/groundingSource';
import type { DocumentPage } from '../../../shared/domain/page';
import type { PaperBrief } from '../../../shared/domain/paperBrief';
import type { ReadMode, SummaryMode } from '../../../shared/domain/readMode';
import type { VideoNotes } from '../../../shared/domain/videoNotes';

export interface RetrievedContent {
  text: string;
  sources: GroundingSource[];
  /** Only set when the content came from analysing a video. */
  videoSource?: GroundingSource | null;
  /** Only set for a video: the notes with their times, and the video they are about. */
  notes?: VideoNotes | null;
  videoId?: string | null;
  /** Set when the text arrived already split into pages. */
  pages?: DocumentPage[];
  /** Set when the source was a research paper. */
  paper?: PaperBrief;
}

/**
 * Driven port: whatever can turn a source into readable text.
 *
 * Today an HTTP adapter talks to this app's own API; the use cases neither
 * know nor care.
 */
export interface ContentGateway {
  fetchArticle(url: string, readMode: ReadMode): Promise<RetrievedContent>;
  analyzeVideo(url: string): Promise<RetrievedContent>;
  summarizeText(text: string, readMode: SummaryMode): Promise<RetrievedContent>;
  extractPdf(base64Data: string, readMode: ReadMode, selection: PdfSelection): Promise<RetrievedContent>;
  briefPaper(input: string): Promise<PaperBrief>;
}
