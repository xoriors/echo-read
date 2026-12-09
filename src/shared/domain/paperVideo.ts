import type { PaperDeck, PaperSlide } from './paperSlides';

/**
 * A paper's deck as a short narrated explainer video: a title card, one scene
 * per slide (as long as its narration), and an end card. Everything here is
 * timing and layout data; drawing it is the client's business, so the same
 * timeline drives watching in the app and the MP4 export.
 */

export const VIDEO_WIDTH = 1920;
export const VIDEO_HEIGHT = 1080;
export const VIDEO_FPS = 30;
export const TITLE_SECONDS = 4;
export const END_SECONDS = 3.5;
/** Silence after each scene's narration, so a scene can land before the next. */
export const SCENE_TAIL_SECONDS = 0.6;
/** Cross-fade between scenes. */
export const FADE_SECONDS = 0.45;

export type VideoSegment =
  | { kind: 'title'; start: number; end: number }
  | { kind: 'slide'; deckIndex: number; start: number; end: number; /** When its narration starts and ends. */ speechStart: number; speechEnd: number }
  | { kind: 'end'; start: number; end: number };

export interface VideoTimeline {
  segments: VideoSegment[];
  duration: number;
}

/** Lays the scenes out on one clock, given how long each slide's narration lasts. */
export function videoTimeline(deck: Pick<PaperDeck, 'slides'>, narrationSeconds: readonly number[]): VideoTimeline {
  const segments: VideoSegment[] = [{ kind: 'title', start: 0, end: TITLE_SECONDS }];
  let clock = TITLE_SECONDS;
  deck.slides.forEach((_, deckIndex) => {
    const speech = Math.max(0, narrationSeconds[deckIndex] ?? 0);
    segments.push({ kind: 'slide', deckIndex, start: clock, end: clock + speech + SCENE_TAIL_SECONDS, speechStart: clock, speechEnd: clock + speech });
    clock += speech + SCENE_TAIL_SECONDS;
  });
  segments.push({ kind: 'end', start: clock, end: clock + END_SECONDS });
  return { segments, duration: clock + END_SECONDS };
}

/** The scene on screen at a time; the last one after the end. */
export function segmentAt(timeline: VideoTimeline, time: number): { segment: VideoSegment; index: number } {
  const index = timeline.segments.findIndex((segment) => time < segment.end);
  const at = index === -1 ? timeline.segments.length - 1 : index;
  return { segment: timeline.segments[at], index: at };
}

const STOP_WORDS = new Set(
  'the a an and or but of to in on for with from by at as is are was were be been it its this that these those than then into over under more most less same each every all any per not no only also just very can will'.split(
    ' ',
  ),
);

function contentWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length > 2 && !STOP_WORDS.has(word));
}

/**
 * When each point of a slide should appear, as a fraction (0–1) of its
 * narration: where the voice first says one of the point's words, after the
 * previous point. A point the voice never names is spread over the part that
 * is left, so points always arrive in order and before the scene ends.
 */
/** By this fraction of the narration every point is on screen. */
const LAST_CUE = 0.65;

export function pointCues(slide: Pick<PaperSlide, 'points' | 'narration'>): number[] {
  const narration = slide.narration.toLowerCase();
  const length = Math.max(1, narration.length);
  const cues: number[] = [];
  let from = 0;
  slide.points.forEach((point, index) => {
    let found = -1;
    for (const word of contentWords(point)) {
      const at = narration.indexOf(word, from);
      if (at !== -1 && (found === -1 || at < found)) found = at;
    }
    // Unnamed: an even share of what is left before the last point is due.
    const start = Math.max(from / length, 0.05);
    const fallback = start + Math.max(0, LAST_CUE - start) / (slide.points.length - index + 1);
    const cue = found === -1 ? fallback : found / length;
    // Every point is up by LAST_CUE, so the scene ends with all of them on screen.
    const latest = LAST_CUE - (slide.points.length - 1 - index) * 0.04;
    const kept = Math.min(latest, Math.max(cue, cues.length > 0 ? cues[cues.length - 1] + 0.04 : 0));
    cues.push(kept);
    from = Math.max(from, Math.round(kept * length) + 1);
  });
  return cues;
}

/** The sentence being spoken at a fraction (0–1) of a narration, for captions. */
export function captionAt(narration: string, fraction: number): string {
  const sentences = narration.match(/[^.!?]+[.!?]*\s*/g) ?? [narration];
  const at = Math.max(0, Math.min(1, fraction)) * narration.length;
  let seen = 0;
  for (const sentence of sentences) {
    seen += sentence.length;
    if (at < seen) return sentence.trim();
  }
  return (sentences[sentences.length - 1] ?? '').trim();
}

/** A results table as grouped bars: one group per metric, one bar per method. */
export interface VideoChart {
  metrics: string[];
  series: Array<{ label: string; values: number[] }>;
  /** Largest value, for the scale. */
  max: number;
}

const MAX_CHART_METRICS = 5;
const MAX_CHART_SERIES = 5;

function numberIn(cell: string): number | null {
  const match = cell.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

/**
 * The numbers of a table, when it is the usual shape for results: a header
 * row, then one row per method with a name and numbers. Columns where any row
 * has no number are left out. Null when there is nothing worth a chart.
 */
export function chartOfTable(rows: readonly string[][]): VideoChart | null {
  const [header, ...body] = rows;
  if (!header || body.length < 2) return null;
  const columns: number[] = [];
  for (let column = 1; column < header.length && columns.length < MAX_CHART_METRICS; column++) {
    if (body.every((row) => numberIn(row[column] ?? '') !== null)) columns.push(column);
  }
  if (columns.length === 0) return null;
  const series = body.slice(0, MAX_CHART_SERIES).map((row) => ({
    label: row[0]?.trim() || '—',
    values: columns.map((column) => numberIn(row[column] ?? '') ?? 0),
  }));
  const max = Math.max(...series.flatMap((item) => item.values));
  if (!(max > 0) || series.some((item) => item.values.some((value) => value < 0))) return null;
  return { metrics: columns.map((column) => header[column]?.trim() || `Column ${column}`), series, max };
}

/** Eases 0–1 in and out. */
export function ease(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/** `m:ss` for a time in seconds. */
export function clockTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
