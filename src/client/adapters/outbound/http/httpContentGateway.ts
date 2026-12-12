import {
  API_ROUTES,
  type AnalyzeVideoRequest,
  type AskVideoRequest,
  type AskVideoResponse,
  type VideoJobResponse,
  type BriefPaperRequest,
  type BriefPaperResponse,
  type DocumentResponse,
  type ExtractPdfRequest,
  type FetchArticleRequest,
  type SummarizeTextRequest,
  type VideoAnalysisResponse,
} from '../../../../shared/contracts/api';
import type { PdfSelection } from '../../../../shared/domain/contentSource';
import type { PaperBrief } from '../../../../shared/domain/paperBrief';
import type { ReadMode, SummaryMode } from '../../../../shared/domain/readMode';
import type {
  AnalyzeVideoOptions,
  ContentGateway,
  RetrievedContent,
  VideoQuestionGateway,
} from '../../../application/ports/contentGateway';
import { RateLimitedError, UpstreamError, ValidationError } from '../../../../shared/domain/errors';
import type { VideoAnswer } from '../../../../shared/domain/videoQa';
import type { VideoDetailChoice } from '../../../../shared/domain/videoJobs';
import { ApiClient, CONTENT_RETRY_POLICY } from './apiClient';

/** Talks to this app's own content API on behalf of the use cases. */
/** How often a running video analysis is polled. */
const POLL_MS = 2_000;
/** A job not done after this is given up on; a 3 h video takes a few minutes. */
const MAX_POLL_MS = 30 * 60_000;
/** A pause before a failed job is started again, so a passing outage can clear. */
const VIDEO_JOB_RETRY_DELAY_MS = 5_000;

function videoOf(response: VideoAnalysisResponse, goal: string | null, detail: VideoDetailChoice): RetrievedContent {
  return {
    text: response.text,
    sources: response.sources,
    videoSource: response.videoSource,
    video: {
      notes: response.notes,
      videoId: response.videoId,
      durationSeconds: response.durationSeconds ?? null,
      channel: response.channel ?? null,
      analyzedAt: response.analyzedAt,
      cached: response.cached,
      goal: response.notes.focus?.goal ?? goal,
      detail,
    },
  };
}

function jobError(error: NonNullable<VideoJobResponse['error']>): Error {
  if (error.status === 429) return new RateLimitedError(error.message, 429, error.retryAfterSeconds);
  if (error.status === 400) return new ValidationError(error.message);
  return new UpstreamError(error.message, error.status);
}

export class HttpContentGateway implements ContentGateway, VideoQuestionGateway {
  constructor(
    private readonly api: ApiClient,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  async fetchArticle(url: string, readMode: ReadMode): Promise<RetrievedContent> {
    return this.api.post<DocumentResponse>(
      API_ROUTES.fetchArticle,
      { url, readMode } satisfies FetchArticleRequest,
      CONTENT_RETRY_POLICY,
    );
  }

  /**
   * Starts an analysis job and polls it, reporting each finished part of a
   * long video. A job that failed on the server's side is started once more,
   * as a plain request answered with a 5xx would have been retried; finished
   * parts of a long video are cached, so the retry only redoes what failed
   * (except for Re-analyze, which skips saved parts by design).
   */
  async analyzeVideo(url: string, options: AnalyzeVideoOptions = {}): Promise<RetrievedContent> {
    try {
      return await this.runVideoJob(url, options);
    } catch (error) {
      if (!(error instanceof UpstreamError) || error.status < 500) throw error;
      await this.sleep(VIDEO_JOB_RETRY_DELAY_MS);
      return this.runVideoJob(url, options);
    }
  }

  private async runVideoJob(url: string, options: AnalyzeVideoOptions): Promise<RetrievedContent> {
    const goal = options.goal?.trim() || undefined;
    let job = await this.api.post<VideoJobResponse>(
      API_ROUTES.videoJobs,
      {
        url,
        ...(goal ? { goal } : {}),
        ...(options.detail === 'high' ? { detail: 'high' } : {}),
        ...(options.refresh ? { refresh: true } : {}),
      } satisfies AnalyzeVideoRequest,
      CONTENT_RETRY_POLICY,
    );
    const deadline = Date.now() + MAX_POLL_MS;
    while (job.status === 'running') {
      if (job.progress) options.onProgress?.(job.progress);
      if (Date.now() > deadline) throw new UpstreamError('The video analysis is taking too long. Please try again.', 504);
      await this.sleep(POLL_MS);
      job = await this.api.get<VideoJobResponse>(`${API_ROUTES.videoJobs}/${encodeURIComponent(job.jobId)}`, CONTENT_RETRY_POLICY);
    }
    if (job.status === 'failed' || !job.result) throw jobError(job.error ?? { message: 'The video analysis failed.', status: 500 });
    return videoOf(job.result, goal ?? null, options.detail ?? 'auto');
  }

  async askVideo(videoId: string, question: string, goal?: string | null): Promise<VideoAnswer> {
    return this.api.post<AskVideoResponse>(
      `${API_ROUTES.videos}/${encodeURIComponent(videoId)}/ask`,
      { question, ...(goal ? { goal } : {}) } satisfies AskVideoRequest,
      CONTENT_RETRY_POLICY,
    );
  }

  async summarizeText(text: string, readMode: SummaryMode): Promise<RetrievedContent> {
    return this.api.post<DocumentResponse>(
      API_ROUTES.summarizeText,
      { text, readMode } satisfies SummarizeTextRequest,
      CONTENT_RETRY_POLICY,
    );
  }

  async extractPdf(base64Data: string, readMode: ReadMode, selection: PdfSelection): Promise<RetrievedContent> {
    return this.api.post<DocumentResponse>(
      API_ROUTES.extractPdf,
      { fileData: base64Data, readMode, selection } satisfies ExtractPdfRequest,
      CONTENT_RETRY_POLICY,
    );
  }

  async briefPaper(input: string): Promise<PaperBrief> {
    return this.api.post<BriefPaperResponse>(
      API_ROUTES.briefPaper,
      { input } satisfies BriefPaperRequest,
      CONTENT_RETRY_POLICY,
    );
  }
}
