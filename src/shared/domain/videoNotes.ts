// notes made from a video, every time is in seconds from the start
import type { VideoSegment, VideoVerdict } from './videoSegments';

export interface VideoPoint {
  t: number;
  /** May hold `code` in backticks, and end with "(opinion)". */
  text: string;
  /** Code or a command shown on screen, verbatim, when the point is about it. */
  code?: string;
}

/** A piece of note text: plain words, or code that was written in backticks. */
export interface TextRun {
  code: boolean;
  text: string;
}

/** Splits note text at `backticks`; a lone backtick stays as plain text. */
export function codeRuns(text: string): TextRun[] {
  const runs: TextRun[] = [];
  let last = 0;
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    const at = match.index ?? 0;
    if (at > last) runs.push({ code: false, text: text.slice(last, at) });
    runs.push({ code: true, text: match[1] });
    last = at + match[0].length;
  }
  if (last < text.length) runs.push({ code: false, text: text.slice(last) });
  return runs;
}

/** The model marks the speaker's opinions with "(opinion)"; this takes the mark off. */
export function splitOpinion(text: string): { text: string; opinion: boolean } {
  const trailing = /\s*\(opinion\)\s*\.?\s*$/i.exec(text);
  if (trailing) return { text: text.slice(0, trailing.index).trimEnd(), opinion: true };
  const leading = /^\s*\(opinion\)\s*/i.exec(text);
  if (leading) return { text: text.slice(leading[0].length), opinion: true };
  return { text, opinion: false };
}

export interface VideoSection {
  start: number;
  end: number;
  title: string;
  points: VideoPoint[];
}

export interface VideoResource {
  t: number;
  label: string;
  url?: string;
}

/** What the reader said they want from the video, answered first and in full. */
export interface VideoFocus {
  goal: string;
  points: VideoPoint[];
}

export interface VideoNotes {
  title: string;
  // three bullets at most
  tldr: string[];
  sections: VideoSection[];
  // tools, books, papers or links the video mentions
  resources: VideoResource[];
  /** Set only when the reader gave a goal. */
  focus?: VideoFocus | null;
  /** Whether the video is worth watching, and which parts. */
  verdict?: VideoVerdict | null;
  /** The whole video split into content and skippable parts. */
  segments?: VideoSegment[];
}

// 742 seconds becomes 12:22, or 0:12:22 when the video is an hour or longer
export function formatTimestamp(seconds: number, withHours: boolean): string {
  const total = Math.max(0, Math.floor(seconds));
  const secondsPart = String(total % 60).padStart(2, '0');

  if (withHours) {
    const hours = Math.floor(total / 3600);
    const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
    return `${hours}:${minutes}:${secondsPart}`;
  }

  return `${Math.floor(total / 60)}:${secondsPart}`;
}

// reads 12:22 or 1:02:15 as seconds, a plain number is taken as seconds, gives NaN when it cannot
export function parseTimestamp(value: unknown): number {
  if (typeof value === 'number') return Number.isSafeInteger(Math.round(value)) ? value : NaN;
  if (typeof value !== 'string') return NaN;

  const text = value.trim();
  const clock = /^(?:(\d+):)?(\d+):(\d{2})$/.exec(text);
  if (clock) {
    const hours = Number(clock[1] ?? 0);
    const minutes = Number(clock[2]);
    const seconds = Number(clock[3]);
    if (seconds >= 60 || (clock[1] !== undefined && minutes >= 60)) return NaN;
    const total = hours * 3600 + minutes * 60 + seconds;
    return Number.isSafeInteger(total) ? total : NaN;
  }

  return /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : NaN;
}

// the link that opens the video at the given second
export function youtubeTimeLink(videoId: string, seconds: number): string {
  return `https://www.youtube.com/watch?v=${videoId}&t=${Math.floor(seconds)}s`;
}

/** Model-provided resources are links only when they have an explicit web URL. */
export function safeVideoResourceUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const url = value.trim();
  if (!/^https?:\/\/[^/\\]/i.test(url) || /[\u0000-\u0020\u007f\\]/.test(url)) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) return undefined;
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname) return parsed.href;
  } catch {
    // Invalid model output is shown as plain text rather than linked.
  }
  return undefined;
}

// the biggest finite time in the notes, close to the length of the video
export function notesLength(notes: VideoNotes): number {
  let biggest = 0;
  const consider = (value: number): void => {
    if (Number.isFinite(value)) biggest = Math.max(biggest, value);
  };

  for (const section of notes.sections) {
    consider(section.start);
    consider(section.end);
    for (const point of section.points) {
      consider(point.t);
    }
  }
  for (const resource of notes.resources) {
    consider(resource.t);
  }
  for (const point of notes.focus?.points ?? []) {
    consider(point.t);
  }
  for (const segment of notes.segments ?? []) {
    consider(segment.end);
  }
  for (const range of notes.verdict?.watchOnly ?? []) {
    consider(range.end);
  }

  return biggest;
}
