import { notesLength, safeVideoResourceUrl, type VideoNotes, type VideoSection } from '../../shared/domain/videoNotes';
import { cleanSegments, cleanVerdict } from './skipMapValidation';

const MAX_TLDR = 3;

// removes the markdown and the [t=...] marks the model sometimes writes
export function cleanVideoText(text: string): string {
  return text
    .replace(/\*\*/g, '')
    .replace(/\[t=[^\]]*\]/g, '')
    .trim();
}

/** Code shown on screen is kept as written, but no longer than a screenful. */
const MAX_CODE_LINES = 12;
const MAX_CODE_CHARS = 800;

function cleanCode(code: string | undefined): { code?: string } {
  if (!code) return {};
  const lines = code.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const kept = lines.slice(0, MAX_CODE_LINES).map((line) => line.trimEnd()).join('\n').slice(0, MAX_CODE_CHARS);
  return kept.trim() ? { code: kept } : {};
}

// a whole number of seconds between 0 and the limit
function clampTime(value: number, limit: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(Math.round(value), 0), limit);
}

/**
 * Makes the notes safe to show, because the model gets times wrong.
 *
 * duration is the real length of the video in seconds. When it is not known
 * we trust the biggest time the model gave.
 */
export function cleanVideoNotes(notes: VideoNotes, duration: number | null): VideoNotes {
  const limit = duration !== null && Number.isFinite(duration) && duration > 0
    ? Math.floor(duration)
    : notesLength(notes);

  const sections = notes.sections
    .filter((section) => Number.isFinite(section.start) && Number.isFinite(section.end))
    .sort((a, b) => a.start - b.start);

  // Work backwards so only a section that survives clipping and text cleanup
  // can shorten its predecessor. An untitled section may still have useful points.
  const validSections: VideoSection[] = [];
  let nextStart = limit;
  for (const section of sections.reverse()) {
    const start = clampTime(section.start, limit);
    const end = clampTime(section.end, nextStart);
    if (start >= end) continue;

    const title = cleanVideoText(section.title);
    const points = section.points
      .map((point) => ({ t: Math.round(point.t), text: cleanVideoText(point.text), ...cleanCode(point.code) }))
      .filter((point) => point.text && point.t >= start && point.t <= end)
      .sort((a, b) => a.t - b.t);
    if (!title && points.length === 0) continue;

    validSections.push({ start, end, title, points });
    nextStart = start;
  }

  return {
    title: cleanVideoText(notes.title),
    tldr: notes.tldr.map(cleanVideoText).filter((line) => line !== '').slice(0, MAX_TLDR),
    sections: validSections.reverse(),
    resources: notes.resources
      .map((resource) => ({
        t: clampTime(resource.t, limit),
        label: cleanVideoText(resource.label),
        url: safeVideoResourceUrl(resource.url),
      }))
      .filter((resource) => resource.label !== ''),
    segments: cleanSegments(notes.segments ?? [], limit),
    verdict: notes.verdict ? cleanVerdict({ ...notes.verdict, reason: cleanVideoText(notes.verdict.reason) }, limit) : null,
    focus: notes.focus
      ? {
          goal: notes.focus.goal.trim(),
          points: notes.focus.points
            .filter((point) => Number.isFinite(point.t))
            .map((point) => ({ t: clampTime(point.t, limit), text: cleanVideoText(point.text), ...cleanCode(point.code) }))
            .filter((point) => point.text !== '')
            .sort((a, b) => a.t - b.t),
        }
      : null,
  };
}
