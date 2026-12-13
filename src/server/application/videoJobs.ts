import { randomUUID } from 'node:crypto';

import { isAppError, messageOf, RateLimitedError } from '../../shared/domain/errors';
import type { VideoProgress } from '../../shared/domain/videoJobs';
import type { VideoAnalysis } from '../domain/contentDocument';
import type { Logger } from './ports/logger';
import {
  normalizeGoal,
  videoCacheKey,
  videoIdOf,
  type AnalyzeVideoCommand,
  type AnalyzeVideoUseCase,
} from './usecases/analyzeVideo';

/** How long a finished job can still be polled. */
const KEEP_FINISHED_MS = 15 * 60_000;
/** A job not finished after this is forgotten, so a hung request cannot pin memory. */
const KEEP_RUNNING_MS = 60 * 60_000;

export interface VideoJobSnapshot {
  jobId: string;
  status: 'running' | 'done' | 'failed';
  progress: VideoProgress | null;
  result: VideoAnalysis | null;
  error: { message: string; status: number; retryAfterSeconds?: number } | null;
}

interface Job {
  snapshot: VideoJobSnapshot;
  key: string;
  promise: Promise<void>;
  expiresAt: number;
}

/**
 * Video analyses run as jobs the browser polls, so a long video can show its
 * parts as they finish instead of a spinner for minutes. Asking for the same
 * video and goal while a job runs joins that job.
 */
export class VideoJobs {
  private readonly jobs = new Map<string, Job>();

  constructor(
    private readonly analyzeVideo: AnalyzeVideoUseCase,
    private readonly logger: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  /** Starts an analysis, or joins the one already running for the same video and goal. */
  start(command: Omit<AnalyzeVideoCommand, 'onProgress'>): VideoJobSnapshot & { settled: Promise<void> } {
    this.sweep();
    // Validates the link and goal before a job exists for them.
    const { videoId } = videoIdOf(command.url);
    const key = videoCacheKey(videoId, normalizeGoal(command.goal), command.detail);

    if (!command.refresh) {
      for (const job of this.jobs.values()) {
        if (job.key === key && job.snapshot.status === 'running') return { ...job.snapshot, settled: job.promise };
      }
    }

    const snapshot: VideoJobSnapshot = { jobId: randomUUID(), status: 'running', progress: null, result: null, error: null };
    const promise = this.analyzeVideo
      .execute({ ...command, onProgress: (progress) => (snapshot.progress = progress) })
      .then((result) => {
        snapshot.result = result;
        snapshot.status = 'done';
      })
      .catch((error: unknown) => {
        snapshot.status = 'failed';
        snapshot.error = {
          message: messageOf(error),
          status: isAppError(error) ? error.status : 500,
          ...(error instanceof RateLimitedError && error.retryAfterSeconds !== undefined
            ? { retryAfterSeconds: error.retryAfterSeconds }
            : {}),
        };
        this.logger.warn('Video analysis failed', { videoId, reason: snapshot.error.message });
      })
      .finally(() => {
        const job = this.jobs.get(snapshot.jobId);
        if (job) job.expiresAt = this.now() + KEEP_FINISHED_MS;
      });

    this.jobs.set(snapshot.jobId, { snapshot, key, promise, expiresAt: this.now() + KEEP_RUNNING_MS });
    return { ...snapshot, settled: promise };
  }

  get(jobId: string): VideoJobSnapshot | null {
    this.sweep();
    return this.jobs.get(jobId)?.snapshot ?? null;
  }

  private sweep(): void {
    const now = this.now();
    for (const [id, job] of this.jobs) {
      if (job.expiresAt <= now) this.jobs.delete(id);
    }
  }
}
