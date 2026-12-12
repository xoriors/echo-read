import { notesLength, safeVideoResourceUrl, type VideoNotes, type VideoSection } from '../../shared/domain/videoNotes';

const MAX_TLDR = 3;

// removes the markdown and the [t=...] marks the model sometimes writes
function cleanText(text: string): string {
  return text
    .replace(/\*\*/g, '')
    .replace(/\[t=[^\]]*\]/g, '')
    .trim();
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

  // Drop unusable sections before they can truncate a valid section.
  const sections: VideoSection[] = notes.sections
    .filter((section) => Number.isFinite(section.start) && Number.isFinite(section.end))
    .map((section) => ({
      start: clampTime(section.start, limit),
      end: clampTime(section.end, limit),
      title: cleanText(section.title),
      points: section.points.map((point) => ({ t: Math.round(point.t), text: cleanText(point.text) })),
    }))
    .filter((section) => section.start < section.end)
    .sort((a, b) => a.start - b.start);

  // a section that starts before the previous one ends cuts the previous one
  for (let i = 1; i < sections.length; i++) {
    if (sections[i].start < sections[i - 1].end) {
      sections[i - 1].end = sections[i].start;
    }
  }

  const validSections = sections
    .filter((section) => section.start < section.end)
    .map((section) => ({
      ...section,
      // a point outside its section is dropped
      points: section.points
        .filter((point) => point.t >= section.start && point.t <= section.end)
        .sort((a, b) => a.t - b.t),
    }));

  return {
    title: cleanText(notes.title),
    tldr: notes.tldr.map(cleanText).filter((line) => line !== '').slice(0, MAX_TLDR),
    sections: validSections,
    resources: notes.resources.map((resource) => ({
      t: clampTime(resource.t, limit),
      label: cleanText(resource.label),
      url: safeVideoResourceUrl(resource.url),
    })),
  };
}
