/**
 * Finding papers worth reading, and keeping the ones chosen.
 *
 * Discovery pulls recent papers from more than one place, merges the
 * duplicates (most AI papers on Hugging Face are arXiv papers), and ranks them
 * against what the reader says they care about. The reading list is where the
 * chosen ones wait while their briefs are written in the background.
 */

export const PAPER_FEEDS = ['huggingface', 'arxiv'] as const;

export type PaperFeedName = (typeof PAPER_FEEDS)[number];

export const PAPER_FEED_LABEL: Record<PaperFeedName, string> = {
  huggingface: 'Hugging Face',
  arxiv: 'arXiv',
};

/** A paper as a feed lists it, before anyone has read it. */
export interface PaperCandidate {
  arxivId: string;
  title: string;
  authors: string[];
  abstract: string;
  /** ISO date. */
  publishedAt: string | null;
  feeds: PaperFeedName[];
  /** Hugging Face community upvotes, when it was listed there. */
  upvotes: number | null;
  comments: number | null;
  codeUrl: string | null;
  categories: string[];
}

/** A candidate with the model's judgement of how much it matters to this reader. */
export interface DiscoveredPaper extends PaperCandidate {
  /** 0 to 10. Null when ranking failed and the list fell back to popularity. */
  score: number | null;
  /** One line on why it scored as it did. */
  why: string | null;
}

export interface DiscoveryRequest {
  /** Free text: what the reader cares about. */
  interests: string;
  /** arXiv categories to list, e.g. `cs.CL`. */
  categories: string[];
}

export interface DiscoveryResult {
  papers: DiscoveredPaper[];
  /** Feeds that could not be read this time; the rest still answered. */
  unavailableFeeds: PaperFeedName[];
  /** False when the model could not rank and the list is by popularity. */
  ranked: boolean;
  generatedAt: string;
}

export const DEFAULT_INTERESTS = 'LLMs, inference and long context, agents, Rust and systems';

export const DEFAULT_CATEGORIES: readonly string[] = ['cs.AI', 'cs.CL', 'cs.LG'];

/** Categories offered as toggles; any valid one can still be typed. */
export const SUGGESTED_CATEGORIES: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'cs.AI', label: 'Artificial Intelligence' },
  { id: 'cs.CL', label: 'Computation and Language' },
  { id: 'cs.LG', label: 'Machine Learning' },
  { id: 'cs.CV', label: 'Computer Vision' },
  { id: 'cs.SE', label: 'Software Engineering' },
  { id: 'cs.PL', label: 'Programming Languages' },
  { id: 'cs.DC', label: 'Distributed Computing' },
  { id: 'cs.CR', label: 'Cryptography and Security' },
  { id: 'stat.ML', label: 'Statistical ML' },
];

/** `cs.CL`, `stat.ML`, `q-bio.NC`, `hep-th`. */
export function isArxivCategory(value: string): boolean {
  return /^[a-z][a-z-]*(\.[A-Za-z]{2,3})?$/.test(value);
}

export const READING_STATUSES = ['queued', 'preparing', 'ready', 'failed'] as const;

export type ReadingStatus = (typeof READING_STATUSES)[number];

export interface ReadingListItem {
  arxivId: string;
  title: string;
  status: ReadingStatus;
  /** Why the brief could not be written, when `failed`. */
  error: string | null;
  addedAt: string;
  updatedAt: string;
  /** When the reader first opened the finished brief; null until then. */
  seenAt: string | null;
}

/** Whether anything on the list is still being worked on, so the view keeps polling. */
export function hasPendingWork(items: readonly ReadingListItem[]): boolean {
  return items.some((item) => item.status === 'queued' || item.status === 'preparing');
}
