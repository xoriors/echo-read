import type { PdfSelection, SourceKind } from '../domain/contentSource';
import type { AppErrorCode } from '../domain/errors';
import type { GroundingSource } from '../domain/groundingSource';
import type { DocumentPage } from '../domain/page';
import type { PaperBrief, PaperFigure } from '../domain/paperBrief';
import type { DiscoveryRequest, DiscoveryResult, ReadingListItem } from '../domain/paperDiscovery';
import type { ReadMode, SummaryMode } from '../domain/readMode';
import type { ExplanationFeedback } from '../domain/explanationFeedback';
import type { Flashcard, QuizItem } from '../domain/studyPack';
import type { PaperChatAction, PaperChatTurn } from '../domain/paperChat';
import type { PaperDeck } from '../domain/paperSlides';
import type { VideoNotes } from '../domain/videoNotes';
import type { VideoDetailChoice, VideoProgress } from '../domain/videoJobs';
import type { VideoAnswer } from '../domain/videoQa';

/**
 * The wire contract between the browser hexagon and the server hexagon.
 *
 * Both sides import these declarations, so a change to a payload breaks
 * compilation on the side that has not caught up yet. Neither side's use cases
 * depend on this file — only their HTTP adapters do.
 */

export const API_ROUTES = {
  fetchArticle: '/api/fetch-article',
  analyzeVideo: '/api/analyze-video',
  /** POST starts (or joins) an analysis; GET `${videoJobs}/:jobId` polls it. */
  videoJobs: '/api/video-jobs',
  /** POST `${videos}/:videoId/ask` asks a question about a video. */
  videos: '/api/videos',
  summarizeText: '/api/summarize-text',
  briefPaper: '/api/brief-paper',
  discoverPapers: '/api/papers/discover',
  readingList: '/api/papers/reading-list',
  readingListAdd: '/api/papers/reading-list/add',
  readingListRemove: '/api/papers/reading-list/remove',
  readingListBrief: '/api/papers/reading-list/brief',
  askPaper: '/api/papers/ask',
  paperFigures: '/api/papers/figures',
  paperSlides: '/api/papers/slides',
  extractPdf: '/api/extract-pdf',
  generateSpeech: '/api/generate-speech',
  studyPack: '/api/study-pack',
  reviewQueue: '/api/review-queue',
  reviewCard: '/api/review-card',
  reviewQuestion: '/api/review-question',
  explainCheck: '/api/explain-check',
  pushConfig: '/api/push/config',
  pushSubscribe: '/api/push/subscribe',
  pushUnsubscribe: '/api/push/unsubscribe',
  sendReminders: '/api/push/send-reminders',
} as const;

export interface FetchArticleRequest {
  url: string;
  readMode: ReadMode;
}

export interface AnalyzeVideoRequest {
  url: string;
  /** What the reader wants from the video; answered first, in full. */
  goal?: string;
  /** Look closer at slides and code, at a higher token cost. */
  detail?: VideoDetailChoice;
  /** Analyse again instead of using the cached notes. */
  refresh?: boolean;
}

/** An analysis in progress or finished. Poll until `status` is not `running`. */
export interface VideoJobResponse {
  jobId: string;
  status: 'running' | 'done' | 'failed';
  progress: VideoProgress | null;
  result: VideoAnalysisResponse | null;
  error: { message: string; status: number; retryAfterSeconds?: number } | null;
}

export interface AskVideoRequest {
  question: string;
  /** The goal the notes were made with, so goal-specific notes can be used. */
  goal?: string;
}

export type AskVideoResponse = VideoAnswer;

export interface BriefPaperRequest {
  /** An arXiv, alphaXiv or Hugging Face Papers link, or a bare arXiv id. */
  input: string;
}

/** The brief itself; see `shared/domain/paperBrief`. */
export type BriefPaperResponse = PaperBrief;

export interface AskPaperRequest {
  /** The paper as the brief read it: an id with its version, e.g. `2512.24601v3`. */
  paper: string;
  question: string;
  action?: PaperChatAction;
  /** Earlier turns, oldest first; the server keeps the newest few. */
  history: ReadonlyArray<Pick<PaperChatTurn, 'role' | 'text'>>;
  /** "Think harder": a stronger model chain at high reasoning effort. */
  deep?: boolean;
}

export interface PaperFiguresRequest {
  /** The paper as the brief read it, e.g. `2512.24601v3`. */
  paper: string;
}

export interface PaperFiguresResponse {
  figures: PaperFigure[];
}

export interface PaperSlidesRequest {
  /** The paper as the brief read it, e.g. `2512.24601v3`. */
  paper: string;
}

export type PaperSlidesResponse = PaperDeck;

export interface AskPaperResponse {
  answer: PaperChatTurn;
}

export type DiscoverPapersRequest = DiscoveryRequest;
export type DiscoverPapersResponse = DiscoveryResult;

export interface ReadingListResponse {
  items: ReadingListItem[];
}

export interface ReadingListAddRequest {
  papers: Array<{ arxivId: string; title: string }>;
}

/** Names one paper on the reader's list, for remove and brief. */
export interface ReadingListPaperRequest {
  arxivId: string;
}

export interface SummarizeTextRequest {
  text: string;
  readMode: SummaryMode;
}

export interface ExtractPdfRequest {
  fileData: string;
  readMode: ReadMode;
  selection: PdfSelection;
}

export interface GenerateSpeechRequest {
  text: string;
  voiceName: string;
  /**
   * The model that rendered the previous part, from that response's `model`.
   * The same voice name is a different voice on a different model, so the
   * server leads with this one when it can. A name it cannot serve is ignored.
   */
  preferredModel?: string;
}

export interface DocumentResponse {
  text: string;
  sources: GroundingSource[];
}

export interface VideoAnalysisResponse extends DocumentResponse {
  videoSource: GroundingSource;
  /** The notes with their times. `text` is the same notes as plain text. */
  notes: VideoNotes;
  videoId: string;
  durationSeconds: number | null;
  channel: string | null;
  /** When the notes were written, ISO 8601. */
  analyzedAt: string;
  /** True when the notes came from the cache instead of a new analysis. */
  cached: boolean;
}

export interface GenerateSpeechResponse {
  /** Raw 16-bit PCM at 24 kHz, base64 encoded. */
  base64Audio: string;
  /** The model that rendered it. Sent back as `preferredModel` for the next part. */
  model: string;
}

export interface ApiErrorResponse {
  error: string;
  /** Lets the caller tell a permanent failure from one worth retrying. */
  code?: AppErrorCode;
  /** Present when the failure is a rate limit and the provider gave a hint. */
  retryAfterSeconds?: number;
}

export interface StudyPackRequest {
  title: string;
  kind: SourceKind;
  /** The document as pages, so generated items can cite one. */
  pages: DocumentPage[];
}

/** A card with its schedule, as the client needs to render and grade it. */
export interface ScheduledCardResponse extends Flashcard {
  id: string;
  documentTitle: string;
  dueAt: string | null;
}

export interface StudyPackResponse {
  packId: string;
  documentId: string;
  /**
   * The model that produced this. Rendered as an AI-generated disclosure,
   * which the EU AI Act requires from 2 August 2026.
   */
  model: string;
  generatedAt: string;
  flashcards: ScheduledCardResponse[];
  quizItems: (QuizItem & { id: string })[];
  preQuestions: { question: string }[];
  selfExplanationPrompts: SelfExplanationPromptResponse[];
  /** Items the model produced that failed verification and were discarded. */
  rejected: number;
  /**
   * Sections of the document that could not be generated at all — a quota
   * exhausted part-way, say. Distinct from `rejected`: those are items that
   * were written and thrown away, this is material never covered. A reader
   * needs to know their deck has a hole in it.
   */
  failedSections: number;
  /** True when an existing pack was returned rather than generated again. */
  reused: boolean;
}

/** Carries an id, because an answer to it is graded and kept. */
export interface SelfExplanationPromptResponse {
  id: string;
  prompt: string;
  sourcePage?: number;
}

/** A question with its schedule, as the client needs to render and grade it. */
export interface ScheduledQuizResponse extends QuizItem {
  id: string;
  documentTitle: string;
  dueAt: string | null;
}

export interface ReviewQueueResponse {
  cards: ScheduledCardResponse[];
  /** The other half of the pack. Questions are scheduled too, since v3. */
  questions: ScheduledQuizResponse[];
}

export interface ReviewCardRequest {
  cardId: string;
  /** 1 again, 2 hard, 3 good, 4 easy. */
  rating: number;
}

export interface ReviewCardResponse {
  dueAt: string;
}

export interface ReviewQuestionRequest {
  quizItemId: string;
  /** Which option was chosen. The server decides whether it was right. */
  chosenIndex: number;
}

export interface ReviewQuestionResponse {
  correct: boolean;
  answerIndex: number;
  rationale?: string;
  dueAt: string;
}

export interface PushConfigResponse {
  /**
   * The VAPID public key a browser subscribes with, or null when reminders are
   * not configured on this server — so the UI can stay quiet rather than ask
   * for a notification permission it cannot use.
   */
  applicationServerKey: string | null;
}

export interface PushSubscribeRequest {
  endpoint: string;
}

export interface ExplainCheckRequest {
  explanationId: string;
  answer: string;
}

export interface ExplainCheckResponse {
  feedback: ExplanationFeedback;
  /**
   * The model that graded this, for the AI-generated disclosure — feedback on
   * someone's own words is exactly where it should not be mistaken for a
   * person's.
   */
  model: string;
  /** Feedback points discarded for citing a page the source does not support. */
  unverified: number;
}
