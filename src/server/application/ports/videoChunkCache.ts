import type { VideoNotes } from '../../../shared/domain/videoNotes';

/** The notes of one finished part of a long video. */
export interface CachedVideoChunk {
  start: number;
  end: number;
  model: string;
  notes: VideoNotes;
}

/**
 * Driven port: finished parts of long videos, so a retry after a failure or
 * restart only sends the parts that are still missing.
 */
export interface VideoChunkCache {
  get(cacheKey: string, promptVersion: number, start: number, end: number): Promise<CachedVideoChunk | null>;
  put(cacheKey: string, promptVersion: number, chunk: CachedVideoChunk): Promise<void>;
}
