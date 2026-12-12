import { Router } from 'express';

import {
  API_ROUTES,
  type AskVideoResponse,
  type BriefPaperResponse,
  type VideoJobResponse,
  type DocumentResponse,
  type VideoAnalysisResponse,
} from '../../../../shared/contracts/api';
import type { BriefPaperUseCase } from '../../../application/usecases/briefPaper';
import type { AnalyzeVideoUseCase } from '../../../application/usecases/analyzeVideo';
import type { AskVideoUseCase } from '../../../application/usecases/askVideo';
import type { VideoJobs, VideoJobSnapshot } from '../../../application/videoJobs';
import type { VideoDetailChoice } from '../../../../shared/domain/videoJobs';
import { ValidationError } from '../../../../shared/domain/errors';
import type { ReadArticleUseCase } from '../../../application/usecases/readArticle';
import type { ReadPdfUseCase } from '../../../application/usecases/readPdf';
import type { SummarizeTextUseCase } from '../../../application/usecases/summarizeText';
import { route } from './errorMiddleware';
import { pdfSelectionOf, readModeOf, requireString, summaryModeOf } from './requestParsing';

export interface ContentUseCases {
  readArticle: ReadArticleUseCase;
  analyzeVideo: AnalyzeVideoUseCase;
  askVideo: AskVideoUseCase;
  videoJobs: VideoJobs;
  summarizeText: SummarizeTextUseCase;
  readPdf: ReadPdfUseCase;
  briefPaper: BriefPaperUseCase;
}

/** How long starting a job waits before answering, so a cached video comes back at once. */
const JOB_START_WAIT_MS = 1_500;

function optionalString(body: unknown, field: string): string | undefined {
  const value = (body as Record<string, unknown> | undefined)?.[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new ValidationError(`${field} must be text`);
  return value;
}

function detailOf(body: unknown): VideoDetailChoice {
  return optionalString(body, 'detail') === 'high' ? 'high' : 'auto';
}

function jobResponse(snapshot: VideoJobSnapshot): VideoJobResponse {
  const { jobId, status, progress, result, error } = snapshot;
  return { jobId, status, progress, result, error };
}

/**
 * Driving adapter: maps HTTP requests onto the content use cases.
 * It parses, delegates and serialises — no business rules live here.
 */
export function contentRouter(useCases: ContentUseCases): Router {
  const router = Router();

  router.post(
    API_ROUTES.fetchArticle,
    route(async (req, res) => {
      const document = await useCases.readArticle.execute({
        url: requireString(req.body, 'url', 'URL'),
        readMode: readModeOf(req.body),
      });
      res.json(document satisfies DocumentResponse);
    }),
  );

  router.post(
    API_ROUTES.analyzeVideo,
    route(async (req, res) => {
      const analysis = await useCases.analyzeVideo.execute({
        url: requireString(req.body, 'url', 'URL'),
        // POST /api/analyze-video?refresh=1 analyses again instead of using the cache.
        refresh: req.query.refresh === '1' || req.body?.refresh === true,
        goal: optionalString(req.body, 'goal'),
        detail: detailOf(req.body),
      });
      res.json(analysis satisfies VideoAnalysisResponse);
    }),
  );

  // The same analysis as a job the browser polls, so long videos show their parts as they finish.
  router.post(
    API_ROUTES.videoJobs,
    route(async (req, res) => {
      const started = useCases.videoJobs.start({
        url: requireString(req.body, 'url', 'URL'),
        refresh: req.query.refresh === '1' || req.body?.refresh === true,
        goal: optionalString(req.body, 'goal'),
        detail: detailOf(req.body),
      });
      await Promise.race([started.settled, new Promise((resolve) => setTimeout(resolve, JOB_START_WAIT_MS))]);
      const snapshot = useCases.videoJobs.get(started.jobId) ?? started;
      res.status(snapshot.status === 'running' ? 202 : 200).json(jobResponse(snapshot));
    }),
  );

  router.get(
    `${API_ROUTES.videoJobs}/:jobId`,
    route(async (req, res) => {
      const snapshot = useCases.videoJobs.get(String(req.params.jobId));
      if (!snapshot) {
        res.status(404).json({ error: 'This analysis has expired. Please analyze the video again.' });
        return;
      }
      res.json(jobResponse(snapshot));
    }),
  );

  router.post(
    `${API_ROUTES.videos}/:videoId/ask`,
    route(async (req, res) => {
      const answer = await useCases.askVideo.execute({
        videoId: String(req.params.videoId),
        question: requireString(req.body, 'question', 'Question'),
        goal: optionalString(req.body, 'goal'),
      });
      res.json(answer satisfies AskVideoResponse);
    }),
  );

  router.post(
    API_ROUTES.summarizeText,
    route(async (req, res) => {
      const document = await useCases.summarizeText.execute({
        text: requireString(req.body, 'text', 'Text'),
        readMode: summaryModeOf(req.body),
      });
      res.json(document satisfies DocumentResponse);
    }),
  );

  router.post(
    API_ROUTES.extractPdf,
    route(async (req, res) => {
      const document = await useCases.readPdf.execute({
        fileData: requireString(req.body, 'fileData', 'PDF data'),
        readMode: readModeOf(req.body),
        selection: pdfSelectionOf(req.body),
      });
      res.json(document satisfies DocumentResponse);
    }),
  );

  router.post(
    API_ROUTES.briefPaper,
    route(async (req, res) => {
      const brief = await useCases.briefPaper.execute({
        input: requireString(req.body, 'input', 'Paper link'),
      });
      res.json(brief satisfies BriefPaperResponse);
    }),
  );

  return router;
}
