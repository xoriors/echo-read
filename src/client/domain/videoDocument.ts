import type { VideoNotes } from '../../shared/domain/videoNotes';
import type { VideoDetailChoice } from '../../shared/domain/videoJobs';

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
  /** How closely it was looked at, so Re-analyze asks the same way. Older entries lack it. */
  detail?: VideoDetailChoice;
}

/** "analyzed 2 days ago", or the date ("Dec 3", with the year if not this one) after a week. */
export function analyzedLabel(analyzedAt: string, now: Date = new Date()): string {
  const date = new Date(analyzedAt);
  if (Number.isNaN(date.getTime())) return '';
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return 'analyzed just now';
  if (minutes < 60) return `analyzed ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `analyzed ${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'analyzed yesterday';
  if (days < 7) return `analyzed ${days} days ago`;
  const sameYear = date.getFullYear() === now.getFullYear();
  return `analyzed ${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })}`;
}
