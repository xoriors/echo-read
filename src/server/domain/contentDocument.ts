import { dedupeSources, type GroundingSource } from '../../shared/domain/groundingSource';
import type { VideoNotes } from '../../shared/domain/videoNotes';

/**
 * A piece of readable content plus the citations that back it.
 * This is what every server use case ultimately produces.
 */
export interface ContentDocument {
  text: string;
  sources: GroundingSource[];
}

/** A content document that is specifically the analysis of one video. */
export interface VideoAnalysis extends ContentDocument {
  videoSource: GroundingSource;
  /** The notes with their times. `text` is the same notes as plain text. */
  notes: VideoNotes;
  videoId: string;
  /** Real length in seconds, when the YouTube Data API gave it. */
  durationSeconds: number | null;
  channel: string | null;
  /** When the notes were written, ISO 8601. */
  analyzedAt: string;
  /** Served from the cache rather than written for this request. */
  cached: boolean;
}

export function contentDocument(text: string, sources: readonly GroundingSource[] = []): ContentDocument {
  return { text: text.trim(), sources: dedupeSources(sources) };
}

export function hasReadableText(document: ContentDocument): boolean {
  return document.text.trim().length > 0;
}
