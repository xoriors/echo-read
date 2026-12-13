/**
 * The Markdown the models write, read as structure instead of shown as
 * asterisks.
 *
 * In-depth summaries are asked for in Markdown (`**Brief Summary:**`, `- `
 * bullets) and short summaries sometimes come back with it anyway. Rendering
 * that text verbatim shows the reader the markup, and reading it aloud spends
 * the listener's time on symbols.
 *
 * This is deliberately a small reader for the subset the models produce —
 * headings, paragraphs, bullet and numbered lists, quotes, fenced code, and
 * bold, italic, inline code and links inside a line — not a CommonMark
 * implementation. It never produces HTML: the result is data that React turns
 * into elements, so model output cannot inject markup or script whatever it
 * contains.
 *
 * Everything is measured against {@link RichText.plain}, the text with the
 * markup taken out. That plain text is what gets narrated, so the word the
 * voice is on, and the word a tap lands on, are both offsets into the same
 * string the screen is drawn from.
 */

export interface InlineMarks {
  bold?: true;
  italic?: true;
  code?: true;
  /** Only ever an http(s) or mailto URL; anything else is shown as text. */
  href?: string;
}

/** A run of text with the same marks. `start`/`end` index into `plain`. */
export interface InlineSpan extends InlineMarks {
  start: number;
  /** Exclusive. */
  end: number;
}

export type BlockKind = 'paragraph' | 'heading' | 'bullet' | 'ordered' | 'quote' | 'code';

export interface Block {
  kind: BlockKind;
  /** 1–6 for a heading. */
  level?: number;
  /** The number a numbered item was written with. */
  number?: number;
  spans: InlineSpan[];
}

export interface RichText {
  /** The text without its markup: what is narrated and what offsets index. */
  plain: string;
  blocks: Block[];
}

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^\s*[-*+•]\s+(.*)$/;
const ORDERED = /^\s*(\d{1,9})[.)]\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const FENCE = /^\s{0,3}(```|~~~)/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;

/** Reads `source` as Markdown. Plain prose comes back as one paragraph per blank-line-separated run. */
export function parseMarkdown(source: string): RichText {
  const builder = new Builder();
  const lines = source.replace(/\r\n?/g, '\n').split('\n');

  let paragraph: string[] = [];
  const flushParagraph = (): void => {
    if (paragraph.length > 0) builder.block('paragraph', paragraph.join('\n'));
    paragraph = [];
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];

    const fence = FENCE.exec(line);
    if (fence) {
      flushParagraph();
      const code: string[] = [];
      index++;
      while (index < lines.length && !lines[index].trimStart().startsWith(fence[1])) code.push(lines[index++]);
      builder.block('code', code.join('\n'), { literal: true });
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      continue;
    }

    if (RULE.test(line)) {
      flushParagraph();
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flushParagraph();
      builder.block('heading', heading[2], { level: heading[1].length });
      continue;
    }

    const bullet = BULLET.exec(line);
    if (bullet) {
      flushParagraph();
      builder.block('bullet', bullet[1]);
      continue;
    }

    const ordered = ORDERED.exec(line);
    if (ordered) {
      flushParagraph();
      builder.block('ordered', ordered[2], { number: Number(ordered[1]) });
      continue;
    }

    const quote = QUOTE.exec(line);
    if (quote) {
      flushParagraph();
      builder.block('quote', quote[1]);
      continue;
    }

    paragraph.push(line.trim());
  }

  flushParagraph();
  return builder.result();
}

/** The text as it should be spoken: `source` without its Markdown. */
export function plainTextOf(source: string): string {
  return parseMarkdown(source).plain;
}

/**
 * Inline Markdown in one line of text, as spans over its plain form. For
 * places that show a model's sentence inside their own layout.
 */
export function parseInline(source: string): { plain: string; spans: InlineSpan[] } {
  const builder = new Builder();
  const spans = builder.inline(source);
  return { plain: builder.result().plain, spans };
}

class Builder {
  private plain = '';
  private readonly blocks: Block[] = [];

  block(kind: BlockKind, text: string, options: { level?: number; number?: number; literal?: boolean } = {}): void {
    // Blocks are separated by a newline so the narrator's sentence splitter
    // treats a heading or a list item as a sentence of its own.
    const before = this.plain.length;
    if (before > 0) this.plain += '\n';
    const spans = options.literal ? this.literal(text) : this.inline(text);
    if (spans.length === 0) {
      this.plain = this.plain.slice(0, before);
      return;
    }
    const block: Block = { kind, spans };
    if (options.level !== undefined) block.level = options.level;
    if (options.number !== undefined) block.number = options.number;
    this.blocks.push(block);
  }

  result(): RichText {
    return { plain: this.plain, blocks: this.blocks };
  }

  private literal(text: string): InlineSpan[] {
    if (!text) return [];
    const start = this.plain.length;
    this.plain += text;
    return [{ start, end: this.plain.length, code: true }];
  }

  inline(text: string): InlineSpan[] {
    const spans: InlineSpan[] = [];
    this.walk(text, {}, spans);
    return spans;
  }

  private emit(text: string, marks: InlineMarks, spans: InlineSpan[]): void {
    if (!text) return;
    const start = this.plain.length;
    this.plain += text;
    const last = spans[spans.length - 1];
    if (last && last.end === start && sameMarks(last, marks)) {
      last.end = this.plain.length;
      return;
    }
    spans.push({ start, end: this.plain.length, ...marks });
  }

  private walk(text: string, marks: InlineMarks, spans: InlineSpan[]): void {
    let buffer = '';
    const flush = (): void => {
      this.emit(buffer, marks, spans);
      buffer = '';
    };

    let index = 0;
    while (index < text.length) {
      const rest = text.slice(index);
      const character = text[index];

      // A backslash makes the next punctuation literal.
      if (character === '\\' && /^\\[\\`*_[\]()#+\-.!~>]/.test(rest)) {
        buffer += text[index + 1];
        index += 2;
        continue;
      }

      if (character === '`') {
        const match = /^(`+)([\s\S]+?)\1(?!`)/.exec(rest);
        if (match) {
          flush();
          this.emit(match[2].replace(/^ (.+) $/, '$1'), { ...marks, code: true }, spans);
          index += match[0].length;
          continue;
        }
      }

      if (character === '[') {
        const match = /^\[([^\]]+)\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/.exec(rest);
        if (match) {
          flush();
          const href = safeHref(match[2]);
          this.walk(match[1], href ? { ...marks, href } : marks, spans);
          index += match[0].length;
          continue;
        }
      }

      if (character === '*' || character === '_') {
        const delimited = emphasisAt(text, index);
        if (delimited) {
          flush();
          const strong = delimited.size >= 2;
          const inner: InlineMarks = { ...marks };
          if (strong) inner.bold = true;
          if (delimited.size !== 2) inner.italic = true;
          this.walk(delimited.inner, inner, spans);
          index = delimited.end;
          continue;
        }
      }

      buffer += character;
      index++;
    }

    flush();
  }
}

/**
 * Emphasis opening at `index`: `*x*`, `**x**`, `***x***` or the `_` forms.
 *
 * The opener must be followed by a non-space and the closer preceded by one,
 * which keeps `2 * 3 * 4` and a lone bullet-like star as text. Underscores
 * also need a word boundary outside them, so `snake_case_name` stays intact.
 */
function emphasisAt(text: string, index: number): { size: number; inner: string; end: number } | null {
  const marker = text[index];
  let size = 0;
  while (text[index + size] === marker && size < 3) size++;

  const after = text[index + size];
  if (after === undefined || /\s/.test(after)) return null;
  if (marker === '_' && index > 0 && /[\p{L}\p{N}]/u.test(text[index - 1])) return null;

  const closer = marker.repeat(size);
  let search = index + size + 1;
  while (search <= text.length - size) {
    const found = text.indexOf(closer, search);
    if (found < 0) return null;
    const before = text[found - 1];
    const beyond = text[found + size];
    const wordAfter = beyond !== undefined && /[\p{L}\p{N}]/u.test(beyond);
    if (!/\s/.test(before) && beyond !== marker && !(marker === '_' && wordAfter)) {
      return { size, inner: text.slice(index + size, found), end: found + size };
    }
    search = found + 1;
  }
  return null;
}

function safeHref(url: string): string | null {
  return /^(https?:\/\/|mailto:)/i.test(url) ? url : null;
}

function sameMarks(a: InlineMarks, b: InlineMarks): boolean {
  return a.bold === b.bold && a.italic === b.italic && a.code === b.code && a.href === b.href;
}
