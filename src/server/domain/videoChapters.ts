import { parseTimestamp } from '../../shared/domain/videoNotes';

/** A chapter the uploader wrote in the description, like `12:22 Rule 3`. */
export interface VideoChapter {
  start: number;
  title: string;
}

/** YouTube's own rules: at least three chapters, the first at 0:00, each at least 10 s long. */
const MIN_CHAPTERS = 3;
const MIN_CHAPTER_SECONDS = 10;

const CHAPTER_LINE = /^\s*(?:[-–•*]\s*)?[([]?((?:\d{1,2}:)?\d{1,2}:\d{2})[)\]]?\s*[-–—:|]?\s*(.*)$/;

/**
 * The chapters in a video description, or none when they do not follow the
 * rules YouTube itself uses to show chapters.
 */
export function parseChapters(description: string, durationSeconds: number | null = null): VideoChapter[] {
  const chapters: VideoChapter[] = [];
  for (const line of description.split(/\r?\n/)) {
    const match = CHAPTER_LINE.exec(line);
    if (!match) continue;
    const start = parseTimestamp(match[1]);
    if (!Number.isFinite(start)) continue;
    if (durationSeconds !== null && start >= durationSeconds) continue;
    const previous = chapters[chapters.length - 1];
    if (previous && start <= previous.start) continue;
    chapters.push({ start, title: match[2].trim() });
  }

  if (chapters.length < MIN_CHAPTERS || chapters[0].start !== 0) return [];
  for (let i = 1; i < chapters.length; i++) {
    if (chapters[i].start - chapters[i - 1].start < MIN_CHAPTER_SECONDS) return [];
  }
  return chapters;
}
