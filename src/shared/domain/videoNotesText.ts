import type { VideoNotes } from './videoNotes';

/**
 * The notes as plain text, for narration, history and the download.
 *
 * No markdown and no times, because narration would read them aloud.
 */
export function notesToPlainText(notes: VideoNotes): string {
  const blocks: string[] = [];

  if (notes.title) {
    blocks.push(notes.title);
  }
  if (notes.tldr.length > 0) {
    blocks.push(['Summary', ...notes.tldr].join('\n'));
  }
  for (const section of notes.sections) {
    blocks.push([section.title, ...section.points.map((point) => point.text)].join('\n'));
  }
  if (notes.resources.length > 0) {
    blocks.push(['Resources', ...notes.resources.map((resource) => resource.label)].join('\n'));
  }

  return blocks.join('\n\n');
}
