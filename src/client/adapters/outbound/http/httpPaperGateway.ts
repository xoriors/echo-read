import {
  API_ROUTES,
  type AskPaperRequest,
  type AskPaperResponse,
  type BriefPaperResponse,
  type DiscoverPapersRequest,
  type DiscoverPapersResponse,
  type PaperFiguresRequest,
  type PaperFiguresResponse,
  type PaperExportConfigResponse,
  type PaperSlidesRequest,
  type PaperSlidesResponse,
  type ReadingListAddRequest,
  type ReadingListPaperRequest,
  type ReadingListResponse,
} from '../../../../shared/contracts/api';
import type { PaperBrief, PaperFigure } from '../../../../shared/domain/paperBrief';
import type { PaperChatTurn } from '../../../../shared/domain/paperChat';
import type { PaperDeck } from '../../../../shared/domain/paperSlides';
import type { DiscoveryRequest, DiscoveryResult, ReadingListItem } from '../../../../shared/domain/paperDiscovery';
import type { PaperGateway } from '../../../application/ports/paperGateway';
import { ApiClient, CONTENT_RETRY_POLICY, type RetryPolicy } from './apiClient';

/** List reads are polled; a failed poll is simply tried again on the next tick. */
const LIST_RETRY_POLICY: RetryPolicy = {
  attempts: 2,
  rateLimitWaitSeconds: 5,
  unavailableWaitSeconds: 5,
  backoffStepMs: 1_000,
};

/**
 * A question is one model call, and "Think harder" is the most expensive one
 * the app makes; the server already walks its own model chain. One more try
 * covers a dropped connection or a garbled answer, where five would ask the
 * same question five times while the reader waits.
 */
const ASK_RETRY_POLICY: RetryPolicy = { ...CONTENT_RETRY_POLICY, attempts: 2 };

/** Papers whose figures are kept for the session; a reader has only a few open. */
const FIGURES_KEPT = 16;

export class HttpPaperGateway implements PaperGateway {
  /**
   * Figures by paper. The gallery and the Markdown download both want them,
   * so the download reuses what the gallery fetched (or is fetching) instead
   * of waiting on arXiv again. A failure is forgotten, so it can be retried.
   */
  private readonly figuresByPaper = new Map<string, Promise<PaperFigure[]>>();
  private clientId: Promise<string | null> | null = null;

  constructor(private readonly api: ApiClient) {}

  discover(request: DiscoveryRequest): Promise<DiscoveryResult> {
    return this.api.post<DiscoverPapersResponse>(
      API_ROUTES.discoverPapers,
      request satisfies DiscoverPapersRequest,
      CONTENT_RETRY_POLICY,
    );
  }

  async readingList(): Promise<ReadingListItem[]> {
    return (await this.api.get<ReadingListResponse>(API_ROUTES.readingList, LIST_RETRY_POLICY)).items;
  }

  async add(papers: ReadonlyArray<{ arxivId: string; title: string }>): Promise<ReadingListItem[]> {
    const body: ReadingListAddRequest = { papers: [...papers] };
    return (await this.api.post<ReadingListResponse>(API_ROUTES.readingListAdd, body, LIST_RETRY_POLICY)).items;
  }

  async remove(arxivId: string): Promise<ReadingListItem[]> {
    return (
      await this.api.post<ReadingListResponse>(
        API_ROUTES.readingListRemove,
        { arxivId } satisfies ReadingListPaperRequest,
        LIST_RETRY_POLICY,
      )
    ).items;
  }

  brief(arxivId: string): Promise<PaperBrief> {
    return this.api.post<BriefPaperResponse>(
      API_ROUTES.readingListBrief,
      { arxivId } satisfies ReadingListPaperRequest,
      LIST_RETRY_POLICY,
    );
  }

  async ask(request: AskPaperRequest): Promise<PaperChatTurn> {
    return (await this.api.post<AskPaperResponse>(API_ROUTES.askPaper, request, ASK_RETRY_POLICY)).answer;
  }

  /** One model call, as a question is: tried once more, not five times. */
  slides(paper: string): Promise<PaperDeck> {
    return this.api.post<PaperSlidesResponse>(API_ROUTES.paperSlides, { paper } satisfies PaperSlidesRequest, ASK_RETRY_POLICY);
  }

  /** Asked once per page load; a failed ask is asked again next time. */
  googleClientId(): Promise<string | null> {
    this.clientId ??= this.api
      .get<PaperExportConfigResponse>(API_ROUTES.paperExportConfig, LIST_RETRY_POLICY)
      .then((config) => config.googleClientId)
      .catch((error: unknown) => {
        this.clientId = null;
        throw error;
      });
    return this.clientId;
  }

  figures(paper: string): Promise<PaperFigure[]> {
    const known = this.figuresByPaper.get(paper);
    if (known) return known;

    const loading = this.api
      .post<PaperFiguresResponse>(API_ROUTES.paperFigures, { paper } satisfies PaperFiguresRequest, LIST_RETRY_POLICY)
      .then((response) => response.figures);
    this.figuresByPaper.set(paper, loading);
    loading.catch(() => {
      if (this.figuresByPaper.get(paper) === loading) this.figuresByPaper.delete(paper);
    });
    while (this.figuresByPaper.size > FIGURES_KEPT) this.figuresByPaper.delete(this.figuresByPaper.keys().next().value as string);
    return loading;
  }
}
