import { codeRuns, formatTimestamp, notesLength, safeVideoResourceUrl, youtubeTimeLink, type VideoNotes, type VideoPoint } from './videoNotes';
import type { VideoQaTurn } from './videoQa';
import { contentSeconds } from './videoSegments';

/** What the notes alone do not know about the video. */
export interface VideoMarkdownMeta {
  videoId: string;
  /** Who published it, when known. */
  channel?: string | null;
  /** Real length in seconds, when known. */
  durationSeconds: number | null;
  /** When the notes were written, as an ISO date or timestamp. */
  analyzedAt: string;
  /** Questions asked about the video, oldest first. */
  questions?: readonly VideoQaTurn[];
}

const VERDICT_LABEL = { watch: 'Watch', skim: 'Skim', skip: 'Skip' } as const;

/**
 * A YAML scalar that is always safe: JSON strings are valid YAML double-quoted
 * scalars, so quotes, colons, hashes and newlines in a title cannot break it.
 */
function yamlString(value: string): string {
  return JSON.stringify(value);
}

/** One line of literal text: a stray newline cannot break a list, and `__init__` or `*` stay as written. */
function oneLine(text: string): string {
  return text
    .replace(/\s*\n\s*/g, ' ')
    .trim()
    .replace(/[\\`*_[\]<>#|~]/g, (char) => `\\${char}`);
}

/** Like oneLine, but text the model put in `backticks` stays a code span. */
function noteLine(text: string): string {
  return codeRuns(text.replace(/\s*\n\s*/g, ' ').trim())
    .map((run) => (run.code ? `\`${run.text}\`` : oneLine(run.text)))
    .join('');
}

/** A point, with the code shown on screen as a fenced block under it. */
function pointLines(time: string, point: VideoPoint): string[] {
  const lines = [`- ${time} ${noteLine(point.text)}`];
  if (point.code) {
    const longest = Math.max(0, ...(point.code.match(/`+/g) ?? []).map((run) => run.length));
    const fence = '`'.repeat(Math.max(3, longest + 1));
    lines.push(`  ${fence}`, ...point.code.split('\n').map((line) => `  ${line}`.trimEnd()), `  ${fence}`);
  }
  return lines;
}

/** One line, unescaped: for YAML, which has its own quoting. */
function plainLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ').trim();
}

/**
 * The notes as Markdown for Obsidian, Notion and the like: YAML frontmatter,
 * then every section and point with a link that opens YouTube at that second.
 */
export function videoNotesToMarkdown(notes: VideoNotes, meta: VideoMarkdownMeta): string {
  const length = meta.durationSeconds ?? notesLength(notes);
  const withHours = length >= 3600;
  const time = (seconds: number): string =>
    `[${formatTimestamp(seconds, withHours)}](${youtubeTimeLink(meta.videoId, seconds)})`;
  const url = `https://www.youtube.com/watch?v=${meta.videoId}`;

  const front = ['---', `title: ${yamlString(plainLine(notes.title) || url)}`];
  if (meta.channel) front.push(`channel: ${yamlString(plainLine(meta.channel))}`);
  front.push(`url: ${url}`);
  if (meta.durationSeconds !== null && meta.durationSeconds > 0) {
    front.push(`duration: ${yamlString(formatTimestamp(meta.durationSeconds, withHours))}`);
  }
  front.push(`analyzed: ${meta.analyzedAt.slice(0, 10)}`, 'source: EchoRead', '---');

  const lines: string[] = [...front, '', `# ${oneLine(notes.title) || url}`, ''];

  if (notes.focus && notes.focus.points.length > 0) {
    lines.push(`## What you asked for: ${oneLine(notes.focus.goal)}`);
    for (const point of notes.focus.points) lines.push(...pointLines(time(point.t), point));
    lines.push('');
  }

  if (notes.verdict) {
    const segments = notes.segments ?? [];
    // Only a known length makes an honest "of N min"; the notes' last time may fall short of it.
    const known = meta.durationSeconds !== null && meta.durationSeconds > 0 ? meta.durationSeconds : 0;
    const matter =
      segments.length > 0 && known > 0
        ? ` (about ${Math.round(contentSeconds(segments) / 60)} of ${Math.max(1, Math.round(known / 60))} min matter)`
        : '';
    lines.push('## Verdict', `**${VERDICT_LABEL[notes.verdict.call]}**${matter}. ${oneLine(notes.verdict.reason)}`.trimEnd());
    if (notes.verdict.watchOnly.length > 0) {
      lines.push('', 'Watch only these parts:');
      for (const range of notes.verdict.watchOnly) {
        lines.push(`- ${time(range.start)}–${formatTimestamp(range.end, withHours)} ${oneLine(range.why)}`.trimEnd());
      }
    }
    lines.push('');
  }

  if (notes.tldr.length > 0) {
    lines.push('## TL;DR');
    for (const line of notes.tldr) lines.push(`- ${noteLine(line)}`);
    lines.push('');
  }

  for (const section of notes.sections) {
    lines.push(`## ${time(section.start)} ${oneLine(section.title)}`.trimEnd());
    for (const point of section.points) lines.push(...pointLines(time(point.t), point));
    lines.push('');
  }

  if (notes.resources.length > 0) {
    lines.push('## Resources');
    for (const resource of notes.resources) {
      const href = safeVideoResourceUrl(resource.url);
      const label = oneLine(resource.label);
      lines.push(`- ${time(resource.t)} ${href ? `[${label}](<${href}>)` : label}`);
    }
    lines.push('');
  }

  const questions = meta.questions ?? [];
  if (questions.length > 0) {
    lines.push('## Questions');
    for (const turn of questions) {
      lines.push('', `**Q:** ${oneLine(turn.question)}`, '', `**A:** ${oneLine(turn.answer)}`);
      if (turn.citations.length > 0) {
        lines.push('', turn.citations.map((citation) => `${time(citation.t)} ${oneLine(citation.quote)}`.trimEnd()).join(' · '));
      }
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}
