import { messageOf } from '../../shared/domain/errors';
import type { Logger } from './ports/logger';
import type { PushSender } from './ports/pushSender';
import type { ReadingJob, ReadingListRepository } from './ports/readingListRepository';
import type { BriefPaperUseCase } from './usecases/briefPaper';

/** Briefs written at once. Each is one large model call; more trips rate limits. */
export const BRIEF_CONCURRENCY = 2;

/**
 * Writes the briefs for papers on reading lists, in the background.
 *
 * The queue lives in the repository, not here: this only drains it. `kick` is
 * called whenever work is added and at boot, and is a no-op while already
 * draining, so there is never more than one set of workers.
 *
 * When a reader's last pending paper finishes, their browsers are pushed. The
 * push carries nothing; the service worker asks what is ready when it wakes.
 */
export class PaperBriefQueue {
  private draining: Promise<void> | null = null;

  constructor(
    private readonly repository: ReadingListRepository,
    private readonly briefPaper: BriefPaperUseCase,
    private readonly push: PushSender,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
    private readonly concurrency = BRIEF_CONCURRENCY,
  ) {}

  /** Re-queues work a stopped process left half done, then drains. */
  async start(): Promise<void> {
    const requeued = await this.repository.requeueInterrupted(this.stamp());
    if (requeued > 0) this.logger.info('Resuming paper briefs', { requeued });
    this.kick();
  }

  /** Starts draining if not already. Returns the drain, for tests to await. */
  kick(): Promise<void> {
    this.draining ??= this.drain().finally(() => {
      this.draining = null;
    });
    return this.draining;
  }

  private async drain(): Promise<void> {
    await Promise.all(Array.from({ length: this.concurrency }, () => this.work()));
  }

  private async work(): Promise<void> {
    for (let job = await this.claim(); job; job = await this.claim()) {
      await this.process(job);
    }
  }

  private async claim(): Promise<ReadingJob | null> {
    try {
      return await this.repository.claimNext(this.stamp());
    } catch (error) {
      this.logger.error('Could not read the paper queue', { reason: messageOf(error) });
      return null;
    }
  }

  private async process(job: ReadingJob): Promise<void> {
    try {
      const brief =
        (await this.repository.existingBrief(job.arxivId)) ??
        (await this.briefPaper.execute({ input: job.arxivId }));
      await this.repository.complete(job, brief, this.stamp());
      this.logger.info('Paper brief ready', { arxivId: job.arxivId });
    } catch (error) {
      this.logger.warn('Paper brief failed', { arxivId: job.arxivId, reason: messageOf(error) });
      await this.repository.fail(job, messageOf(error), this.stamp()).catch(() => {});
    }

    await this.notifyWhenDone(job.ownerId);
  }

  private async notifyWhenDone(ownerId: string): Promise<void> {
    try {
      if ((await this.repository.pendingCount(ownerId)) > 0) return;
      const endpoints = await this.repository.pushEndpoints(ownerId);
      await Promise.all(endpoints.map((endpoint) => this.push.send(endpoint)));
    } catch (error) {
      // A missed notification is not worth failing a finished brief over.
      this.logger.warn('Could not notify that briefs are ready', { reason: messageOf(error) });
    }
  }

  private stamp(): string {
    return this.now().toISOString();
  }
}
