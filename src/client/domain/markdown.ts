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

/** A closing run of `#` is dropped only when a space sets it apart, so `# C#` keeps its `#`. */
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const BULLET = /^\s*[-*+•]\s+(.*)$/;
const ORDERED = /^\s*(\d{1,9})[.)]\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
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
      // Closed only by a run of the same character, at least as long, with nothing after it.
      const closer = new RegExp(`^\\s{0,3}${fence[1][0] === '`' ? '`' : '~'}{${fence[1].length},}\\s*$`);
      while (index < lines.length && !closer.test(lines[index])) code.push(lines[index++]);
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
 * `source` without its inline Markdown, keeping every line as written. For
 * text meant to be plain, such as a brief, where a line like `2024. Results`
 * must not be taken for a numbered item.
 */
export function plainInlineOf(source: string): string {
  return parseInline(source).plain;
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
    const scan = new DelimiterIndex(text);
    let buffer = '';
    const flush = (): void => {
      this.emit(buffer, marks, spans);
      buffer = '';
    };

    let index = 0;
    while (index < text.length) {
      const character = text[index];

      // A backslash makes the next punctuation literal.
      if (character === '\\' && /[\\`*_[\]()#+\-.!~>]/.test(text[index + 1] ?? '')) {
        buffer += text[index + 1];
        index += 2;
        continue;
      }

      if (character === '`') {
        const code = scan.codeAt(index);
        if (code) {
          flush();
          this.emit(code.inner.replace(/^ (.+) $/, '$1'), { ...marks, code: true }, spans);
          index = code.end;
          continue;
        }
      }

      if (character === '[') {
        LINK.lastIndex = index;
        const match = LINK.exec(text);
        if (match) {
          // Read before recursing: the label's own walk reuses the shared sticky regex.
          const end = LINK.lastIndex;
          flush();
          const href = safeHref(match[2]);
          this.walk(match[1], href ? { ...marks, href } : marks, spans);
          index = end;
          continue;
        }
      }

      if (character === '*' || character === '_') {
        const delimited = scan.emphasisAt(index);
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
        // An opener that matched nothing is text, and so is the rest of its run.
        let run = 1;
        while (text[index + run] === character) run++;
        buffer += character.repeat(run);
        index += run;
        continue;
      }

      buffer += character;
      index++;
    }

    flush();
  }
}

/**
 * `[label](url)`, sticky so it is tried exactly where the scan stands. The
 * label and URL are bounded so a page of unclosed brackets stays linear, and
 * the URL may hold one level of balanced parentheses, as Wikipedia's do.
 */
const LINK = /\[([^\]\n]{1,500})\]\(\s*<?((?:[^\s()<>]|\([^\s()<>]*\)){1,2048})>?(?:\s+"[^"]*")?\s*\)/y;

const isWord = (character: string | undefined): boolean => character !== undefined && /[\p{L}\p{N}]/u.test(character);
const isSpace = (character: string | undefined): boolean => character === undefined || /\s/.test(character);

/**
 * Where the closing delimiters of one piece of text are, found once.
 *
 * Whether a run can close emphasis depends only on the characters around it,
 * never on the opener, so every candidate is listed in one pass and each
 * opener finds its closer by binary search. Scanning forward from each opener
 * instead is quadratic on text full of stray stars, and pasted text can be
 * hundreds of thousands of characters.
 */
class DelimiterIndex {
  private readonly closers = new Map<string, number[]>();
  private codeRuns: Map<number, number[]> | null = null;

  constructor(private readonly text: string) {}

  /**
   * Emphasis opening at `index`: `*x*`, `**x**`, `***x***` or the `_` forms.
   *
   * The opener must be followed by a non-space and the closer preceded by one,
   * which keeps `2 * 3 * 4` and a lone star as text. A single star or any
   * underscore also needs a word boundary outside it, so `2*3*4` and
   * `snake_case_name` stay as written.
   */
  emphasisAt(index: number): { size: number; inner: string; end: number } | null {
    const { text } = this;
    const marker = text[index];
    let size = 0;
    while (text[index + size] === marker && size < 3) size++;

    if (isSpace(text[index + size])) return null;
    if (index > 0 && text[index - 1] === marker) return null;
    if ((marker === '_' || size === 1) && isWord(text[index - 1])) return null;

    const found = firstAtLeast(this.closersFor(marker, size), index + size + 1);
    if (found === null) return null;
    return { size, inner: text.slice(index + size, found), end: found + size };
  }

  /** An inline code span opening at `index`: closed by a run of exactly as many backticks. */
  codeAt(index: number): { inner: string; end: number } | null {
    const { text } = this;
    if ((index > 0 && text[index - 1] === '`') || escaped(text, index)) return null;
    let size = 0;
    while (text[index + size] === '`') size++;
    const found = firstAtLeast(this.codeRunsOf(size), index + size + 1);
    if (found === null) return null;
    return { inner: text.slice(index + size, found), end: found + size };
  }

  private closersFor(marker: string, size: number): number[] {
    const key = marker.repeat(size);
    let positions = this.closers.get(key);
    if (positions) return positions;

    positions = [];
    const { text } = this;
    for (let at = text.indexOf(key, 1); at >= 0; at = text.indexOf(key, at + 1)) {
      if (isSpace(text[at - 1])) continue;
      if (escaped(text, at) || this.insideCode(at)) continue;
      // Part of a longer run: `*a **b** c*` closes on its last star, not inside `**`.
      if (text[at - 1] === marker || text[at + size] === marker) continue;
      if ((marker === '_' || size === 1) && isWord(text[at + size])) continue;
      positions.push(at);
    }
    this.closers.set(key, positions);
    return positions;
  }

  private codeSpans: Array<[number, number]> | null = null;

  /** Whether `at` falls inside a code span, where stars are only characters. */
  private insideCode(at: number): boolean {
    if (!this.codeSpans) {
      this.codeSpans = [];
      for (let index = this.text.indexOf('`'); index >= 0; ) {
        const code = this.codeAt(index);
        if (code) {
          this.codeSpans.push([index, code.end]);
          index = this.text.indexOf('`', code.end);
        } else {
          let run = 0;
          while (this.text[index + run] === '`') run++;
          index = this.text.indexOf('`', index + run);
        }
      }
    }
    const spans = this.codeSpans;
    let low = 0;
    let high = spans.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (spans[middle][1] <= at) low = middle + 1;
      else high = middle;
    }
    return low < spans.length && spans[low][0] <= at;
  }

  private codeRunsOf(size: number): number[] {
    if (!this.codeRuns) {
      this.codeRuns = new Map();
      const { text } = this;
      for (let at = text.indexOf('`'); at >= 0; ) {
        let run = 0;
        while (text[at + run] === '`') run++;
        // An escaped backtick is a character, not a delimiter.
        if (!escaped(text, at)) {
          const list = this.codeRuns.get(run) ?? [];
          list.push(at);
          this.codeRuns.set(run, list);
        }
        at = text.indexOf('`', at + run);
      }
    }
    return this.codeRuns.get(size) ?? [];
  }
}

/** Whether the character at `at` follows an odd run of backslashes, which makes it literal. */
function escaped(text: string, at: number): boolean {
  let slashes = 0;
  while (text[at - 1 - slashes] === '\\') slashes++;
  return slashes % 2 === 1;
}

/** The first value in sorted `values` that is at least `floor`, or null. */
function firstAtLeast(values: number[], floor: number): number | null {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] < floor) low = middle + 1;
    else high = middle;
  }
  return low < values.length ? values[low] : null;
}

function safeHref(url: string): string | null {
  return /^(https?:\/\/|mailto:)/i.test(url) ? url : null;
}

function sameMarks(a: InlineMarks, b: InlineMarks): boolean {
  return a.bold === b.bold && a.italic === b.italic && a.code === b.code && a.href === b.href;
}
