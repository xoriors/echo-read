import type { VideoChapter } from './videoChapters';

/** One part of a long video, analysed on its own. Times are seconds from the start. */
export interface VideoChunk {
  start: number;
  end: number;
}

/** Videos up to this length are analysed in one go. */
export const SINGLE_CHUNK_MAX_SECONDS = 45 * 60;
/** How long a fixed window is. */
export const CHUNK_SECONDS = 25 * 60;
/** How much two fixed windows share, so a point said at the cut is not lost. */
export const CHUNK_OVERLAP_SECONDS = 30;
/** A last window shorter than this is folded into the one before. */
const MIN_TAIL_SECONDS = 5 * 60;
/** Chapters are grouped until a chunk would pass this length. */
const MAX_CHAPTER_CHUNK_SECONDS = 30 * 60;

/**
 * How to split a video for analysis.
 *
 * A short video, or one of unknown length, is one chunk. Otherwise the
 * uploader's chapters are grouped into chunks of up to about half an hour,
 * because a chapter boundary is a natural cut. Without chapters it is fixed
 * windows that overlap a little.
 */
export function planChunks(durationSeconds: number | null, chapters: readonly VideoChapter[] = []): VideoChunk[] {
  if (durationSeconds === null || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return [{ start: 0, end: durationSeconds !== null && durationSeconds > 0 ? durationSeconds : 0 }];
  }
  const duration = Math.floor(durationSeconds);
  if (duration <= SINGLE_CHUNK_MAX_SECONDS) return [{ start: 0, end: duration }];

  if (chapters.length > 0) return chunksFromChapters(duration, chapters);
  return fixedWindows(0, duration);
}

function fixedWindows(from: number, to: number): VideoChunk[] {
  const chunks: VideoChunk[] = [];
  let start = from;
  while (start < to) {
    let end = Math.min(start + CHUNK_SECONDS, to);
    if (to - end < MIN_TAIL_SECONDS) end = to;
    chunks.push({ start: Math.max(from, start === from ? start : start - CHUNK_OVERLAP_SECONDS), end });
    start = end;
  }
  return chunks;
}

function chunksFromChapters(duration: number, chapters: readonly VideoChapter[]): VideoChunk[] {
  const bounds = chapters
    .map((chapter, index) => ({ start: chapter.start, end: chapters[index + 1]?.start ?? duration }))
    .filter((chapter) => chapter.start < duration && chapter.end > chapter.start);

  const chunks: VideoChunk[] = [];
  let current: VideoChunk | null = null;
  for (const chapter of bounds) {
    // A single chapter longer than a chunk is cut into windows of its own.
    if (chapter.end - chapter.start > MAX_CHAPTER_CHUNK_SECONDS) {
      if (current) chunks.push(current);
      current = null;
      chunks.push(...fixedWindows(chapter.start, chapter.end));
      continue;
    }
    if (current && chapter.end - current.start <= MAX_CHAPTER_CHUNK_SECONDS) {
      current.end = chapter.end;
    } else {
      if (current) chunks.push(current);
      current = { ...chapter };
    }
  }
  if (current) chunks.push(current);

  // A tiny last chunk costs a whole request for little; fold it in.
  const last = chunks[chunks.length - 1];
  const before = chunks[chunks.length - 2];
  if (last && before && last.end - last.start < MIN_TAIL_SECONDS && before.end === last.start) {
    before.end = last.end;
    chunks.pop();
  }
  return chunks;
}
