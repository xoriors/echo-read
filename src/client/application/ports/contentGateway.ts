import type { PdfSelection } from '../../../shared/domain/contentSource';
import type { GroundingSource } from '../../../shared/domain/groundingSource';
import type { DocumentPage } from '../../../shared/domain/page';
import type { PaperBrief } from '../../../shared/domain/paperBrief';
import type { ReadMode, SummaryMode } from '../../../shared/domain/readMode';
import type { VideoDetailChoice, VideoProgress } from '../../../shared/domain/videoJobs';
import type { VideoAnswer } from '../../../shared/domain/videoQa';
import type { OpenVideo } from '../../domain/videoDocument';

export interface RetrievedContent {
  text: string;
  sources: GroundingSource[];
  /** Only set when the content came from analysing a video. */
  videoSource?: GroundingSource | null;
  /** Only set for a video: the notes with their times, and what is known about the video. */
  video?: OpenVideo | null;
  /** Set when the text arrived already split into pages. */
  pages?: DocumentPage[];
  /** Set when the source was a research paper. */
  paper?: PaperBrief;
}

export interface AnalyzeVideoOptions {
  goal?: string;
  detail?: VideoDetailChoice;
  /** Analyse again instead of using the cached notes. */
  refresh?: boolean;
  /** Told as the parts of a long video finish. */
  onProgress?: (progress: VideoProgress) => void;
}

/** Driven port: questions about a video that was analysed. */
export interface VideoQuestionGateway {
  askVideo(videoId: string, question: string, goal?: string | null): Promise<VideoAnswer>;
}

/**
 * Driven port: whatever can turn a source into readable text.
 *
 * Today an HTTP adapter talks to this app's own API; the use cases neither
 * know nor care.
 */
export interface ContentGateway {
  fetchArticle(url: string, readMode: ReadMode): Promise<RetrievedContent>;
  analyzeVideo(url: string, options?: AnalyzeVideoOptions): Promise<RetrievedContent>;
  summarizeText(text: string, readMode: SummaryMode): Promise<RetrievedContent>;
  extractPdf(base64Data: string, readMode: ReadMode, selection: PdfSelection): Promise<RetrievedContent>;
  briefPaper(input: string): Promise<PaperBrief>;
}
