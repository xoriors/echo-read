import { Router } from 'express';

import {
  type AskPaperRequest,
  API_ROUTES,
  type AskPaperResponse,
  type BriefPaperResponse,
  type DiscoverPapersResponse,
  type PaperFiguresResponse,
  type PaperExportConfigResponse,
  type PaperSlidesResponse,
  type ReadingListResponse,
} from '../../../../shared/contracts/api';
import { parseArxivId } from '../../../../shared/domain/arxiv';
import { ContentUnavailableError, ValidationError } from '../../../../shared/domain/errors';
import type { PaperBriefQueue } from '../../../application/paperBriefQueue';
import type { ReadingListRepository } from '../../../application/ports/readingListRepository';
import type { AskPaperUseCase } from '../../../application/usecases/askPaper';
import type { PaperFiguresUseCase } from '../../../application/usecases/paperFigures';
import type { PaperSlidesUseCase } from '../../../application/usecases/paperSlides';
import type { DiscoverPapersUseCase } from '../../../application/usecases/discoverPapers';
import { isPaperChatAction } from '../../../../shared/domain/paperChat';
import { route } from './errorMiddleware';

/** More than a day's reading is a backlog; this also bounds one request's cost. */
export const MAX_PAPERS_PER_ADD = 20;

export interface PapersUseCases {
  discoverPapers: DiscoverPapersUseCase;
  readingList: ReadingListRepository;
  briefQueue: PaperBriefQueue;
  askPaper: AskPaperUseCase;
  paperFigures: PaperFiguresUseCase;
  paperSlides: PaperSlidesUseCase;
}

/**
 * Driving adapter for discovery and the reading list.
 *
 * Like the study routes, every reading-list route works from the signed owner
 * cookie, never from an id the client sends.
 */
export function papersRouter(
  { discoverPapers, readingList, briefQueue, askPaper, paperFigures, paperSlides }: PapersUseCases,
  { googleClientId }: { googleClientId?: string } = {},
): Router {
  const router = Router();
  const now = (): string => new Date().toISOString();

  router.post(
    API_ROUTES.discoverPapers,
    route(async (request, response) => {
      const body = (request.body ?? {}) as Record<string, unknown>;
      const result = await discoverPapers.execute({
        interests: typeof body.interests === 'string' ? body.interests : undefined,
        categories: Array.isArray(body.categories) ? body.categories.filter((c): c is string => typeof c === 'string') : undefined,
      });
      response.json(result satisfies DiscoverPapersResponse);
    }),
  );

  router.get(
    API_ROUTES.readingList,
    route(async (_request, response) => {
      response.json({ items: await readingList.list(response.locals.ownerId) } satisfies ReadingListResponse);
    }),
  );

  router.post(
    API_ROUTES.readingListAdd,
    route(async (request, response) => {
      const papers = papersOf(request.body);
      await readingList.add(response.locals.ownerId, papers, now());
      // Not awaited: the reader gets their list back now, and the briefs are
      // written after the response.
      void briefQueue.kick();
      response.json({ items: await readingList.list(response.locals.ownerId) } satisfies ReadingListResponse);
    }),
  );

  router.post(
    API_ROUTES.readingListRemove,
    route(async (request, response) => {
      await readingList.remove(response.locals.ownerId, arxivIdOf(request.body));
      response.json({ items: await readingList.list(response.locals.ownerId) } satisfies ReadingListResponse);
    }),
  );

  router.post(
    API_ROUTES.readingListBrief,
    route(async (request, response) => {
      const ownerId = response.locals.ownerId;
      const arxivId = arxivIdOf(request.body);
      const brief = await readingList.brief(ownerId, arxivId);
      if (!brief) throw new ContentUnavailableError('That brief is not ready yet.');
      await readingList.markSeen(ownerId, arxivId, now());
      response.json(brief satisfies BriefPaperResponse);
    }),
  );

  router.post(
    API_ROUTES.askPaper,
    route(async (request, response) => {
      const body = (request.body ?? {}) as Record<string, unknown>;
      const answer = await askPaper.execute({
        paper: typeof body.paper === 'string' ? body.paper : '',
        question: typeof body.question === 'string' ? body.question : '',
        action: isPaperChatAction(body.action) ? body.action : undefined,
        history: Array.isArray(body.history) ? (body.history as AskPaperRequest['history']) : [],
        deep: body.deep === true,
      });
      response.json({ answer } satisfies AskPaperResponse);
    }),
  );

  router.post(
    API_ROUTES.paperFigures,
    route(async (request, response) => {
      const paper = (request.body as Record<string, unknown> | null)?.paper;
      const figures = await paperFigures.execute({ paper: typeof paper === 'string' ? paper : '' });
      response.json({ figures } satisfies PaperFiguresResponse);
    }),
  );

  router.post(
    API_ROUTES.paperSlides,
    route(async (request, response) => {
      const paper = (request.body as Record<string, unknown> | null)?.paper;
      const deck = await paperSlides.execute({ paper: typeof paper === 'string' ? paper : '' });
      response.json(deck satisfies PaperSlidesResponse);
    }),
  );

  // A client id is public by design: the browser shows it to Google.
  router.get(API_ROUTES.paperExportConfig, (_request, response) => {
    response.json({ googleClientId: googleClientId ?? null } satisfies PaperExportConfigResponse);
  });

  return router;
}

function arxivIdOf(body: unknown): string {
  const id = parseArxivId(String((body as Record<string, unknown> | null)?.arxivId ?? ''));
  if (!id) throw new ValidationError('An arXiv id is required.');
  return id.id;
}

function papersOf(body: unknown): Array<{ arxivId: string; title: string }> {
  const raw = (body as Record<string, unknown> | null)?.papers;
  if (!Array.isArray(raw) || raw.length === 0) throw new ValidationError('Choose at least one paper.');
  if (raw.length > MAX_PAPERS_PER_ADD) throw new ValidationError(`Add at most ${MAX_PAPERS_PER_ADD} papers at a time.`);

  return raw.map((entry) => {
    const record = entry as Record<string, unknown> | null;
    const id = parseArxivId(String(record?.arxivId ?? ''));
    if (!id) throw new ValidationError('Every paper needs an arXiv id.');
    const title = typeof record?.title === 'string' && record.title.trim() ? record.title.trim().slice(0, 500) : `arXiv:${id.id}`;
    return { arxivId: id.id, title };
  });
}
