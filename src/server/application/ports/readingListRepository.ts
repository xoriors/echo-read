import type { PaperBrief } from '../../../shared/domain/paperBrief';
import type { ReadingListItem } from '../../../shared/domain/paperDiscovery';

export interface ReadingJob {
  ownerId: string;
  arxivId: string;
}

/**
 * Driven port: a reader's reading list, which doubles as the queue of briefs
 * still to write.
 *
 * Keeping the queue in storage rather than in memory is what makes background
 * work survive the machine stopping: the app scales to zero when idle, and
 * whatever was mid-brief is picked up again at the next boot.
 */
export interface ReadingListRepository {
  /** Adds papers as queued. A paper already listed is left alone unless it failed, which re-queues it. */
  add(ownerId: string, papers: ReadonlyArray<{ arxivId: string; title: string }>, at: string): Promise<void>;
  list(ownerId: string): Promise<ReadingListItem[]>;
  remove(ownerId: string, arxivId: string): Promise<void>;
  /** The finished brief, or null when there is none (yet). */
  brief(ownerId: string, arxivId: string): Promise<PaperBrief | null>;
  markSeen(ownerId: string, arxivId: string, at: string): Promise<void>;

  /** Moves the oldest queued item to 'preparing' and returns it; null when the queue is empty. */
  claimNext(at: string): Promise<ReadingJob | null>;
  complete(job: ReadingJob, brief: PaperBrief, at: string): Promise<void>;
  fail(job: ReadingJob, error: string, at: string): Promise<void>;
  /** A brief anyone already has for this paper, so it is not paid for twice. */
  existingBrief(arxivId: string): Promise<PaperBrief | null>;
  /** Puts work a stopped process left in 'preparing' back in the queue. Returns how many. */
  requeueInterrupted(at: string): Promise<number>;
  /** Items still queued or preparing for this reader. */
  pendingCount(ownerId: string): Promise<number>;
  /** Where to push "your briefs are ready" for this reader. */
  pushEndpoints(ownerId: string): Promise<string[]>;
}
