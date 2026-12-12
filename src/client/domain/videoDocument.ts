import type { VideoNotes } from '../../shared/domain/videoNotes';

/** An analysed video as the page holds it, and as history keeps it. */
export interface OpenVideo {
  notes: VideoNotes;
  videoId: string;
  durationSeconds: number | null;
  channel: string | null;
  /** When the notes were written, ISO 8601. */
  analyzedAt: string;
  /** Served from the cache rather than written for this request. */
  cached: boolean;
  /** What the reader asked of the video, when they did. */
  goal: string | null;
}

/** "analyzed Dec 12", or with the year when it was not this year. */
export function analyzedLabel(analyzedAt: string, now: Date = new Date()): string {
  const date = new Date(analyzedAt);
  if (Number.isNaN(date.getTime())) return '';
  const sameYear = date.getFullYear() === now.getFullYear();
  return `analyzed ${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })}`;
}
