import React, { forwardRef, useMemo, useRef } from 'react';

import { activeWordRange, wordStartAt, type TextRange } from '../../../../domain/highlighting';
import { parseMarkdown, type Block, type InlineSpan, type RichText } from '../../../../domain/markdown';
import { ACTIVE_WORD_ID } from '../hooks/useAutoScroll';

interface HighlightedTextProps {
  text: string;
  /**
   * Read `text` as Markdown and draw its structure. Narration must then be
   * given {@link plainTextOf}(text), the string every offset here refers to.
   */
  markdown?: boolean;
  /** Narration progress through the document, 0–1. */
  progress: number;
  highlight: boolean;
  fontSize: number;
  /** While false the text is inert: taps select and scroll as usual. */
  tapToSeek: boolean;
  onSeekToCharacter: (characterIndex: number) => void;
}

/** How far a pointer may travel and still count as a tap rather than a scroll. */
const TAP_SLOP_PX = 10;

/** Beyond this a press reads as a long-press — on touch, the selection gesture. */
const TAP_MAX_MS = 700;

interface PointerStart {
  x: number;
  y: number;
  time: number;
}

/**
 * Renders the document and marks the word currently being spoken.
 * The word to mark is decided by the domain; this only paints it.
 *
 * Tapping a word plays from there. A tap is the one gesture that behaves the
 * same under a mouse and a finger — unlike double-click, which on touch
 * collides with double-tap-to-zoom and the selection handles.
 *
 * Every run of text carries the offset it starts at in the plain text, so a
 * tap is measured from the run it lands in rather than from the top of the
 * document: list markers and the gaps between blocks are not characters.
 */
export const HighlightedText = forwardRef<HTMLDivElement, HighlightedTextProps>(function HighlightedText(
  { text, markdown = false, progress, highlight, fontSize, tapToSeek, onSeekToCharacter },
  ref,
) {
  const start = useRef<PointerStart | null>(null);
  const rich = useMemo(() => (markdown ? parseMarkdown(text) : asPlainText(text)), [markdown, text]);
  const active = highlight ? activeWordRange(rich.plain, progress) : null;

  const seekHandlers = tapToSeek
    ? {
        onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
          start.current = { x: event.clientX, y: event.clientY, time: event.timeStamp };
        },
        onPointerCancel: () => {
          start.current = null;
        },
        onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => {
          const from = start.current;
          start.current = null;
          if (!from || !isTap(event, from)) return;

          const offset = characterOffsetAt(event.currentTarget, event.clientX, event.clientY);
          if (offset !== null) onSeekToCharacter(wordStartAt(rich.plain, offset));
        },
      }
    : {};

  return (
    <div
      ref={ref}
      {...seekHandlers}
      title={tapToSeek ? 'Tap any word to play from there' : undefined}
      className={
        'text-chrome leading-relaxed transition-all duration-200 space-y-[0.6em] break-words' +
        (tapToSeek ? ' cursor-pointer touch-manipulation' : '')
      }
      style={{ fontSize: `${fontSize}px` }}
    >
      {groupLists(rich.blocks).map((group, index) => (
        <BlockGroup key={index} group={group} plain={rich.plain} active={active} />
      ))}
    </div>
  );
});

function asPlainText(text: string): RichText {
  return { plain: text, blocks: text ? [{ kind: 'paragraph', spans: [{ start: 0, end: text.length }] }] : [] };
}

type Group = { list: 'bullet' | 'ordered'; items: Block[] } | { block: Block };

/** Consecutive list items become one list, so markers and numbering run on. */
function groupLists(blocks: Block[]): Group[] {
  const groups: Group[] = [];
  for (const block of blocks) {
    const last = groups[groups.length - 1];
    if (block.kind === 'bullet' || block.kind === 'ordered') {
      if (last && 'list' in last && last.list === block.kind) last.items.push(block);
      else groups.push({ list: block.kind, items: [block] });
    } else {
      groups.push({ block });
    }
  }
  return groups;
}

interface PaintProps {
  plain: string;
  active: TextRange | null;
}

function BlockGroup({ group, plain, active }: PaintProps & { group: Group }): React.JSX.Element {
  if ('list' in group) {
    const items = group.items.map((item, index) => (
      <li key={index} className="pl-1">
        <Spans spans={item.spans} plain={plain} active={active} />
      </li>
    ));
    return group.list === 'ordered' ? (
      <ol start={group.items[0].number ?? 1} className="list-decimal pl-[1.5em] space-y-[0.35em]">
        {items}
      </ol>
    ) : (
      <ul className="list-disc pl-[1.5em] space-y-[0.35em]">{items}</ul>
    );
  }

  const { block } = group;
  const content = <Spans spans={block.spans} plain={plain} active={active} />;
  switch (block.kind) {
    case 'heading': {
      const size = block.level === 1 ? 'text-[1.4em]' : block.level === 2 ? 'text-[1.25em]' : 'text-[1.1em]';
      return <p role="heading" aria-level={Math.min(block.level ?? 3, 6)} className={`${size} font-bold text-fg pt-[0.3em]`}>{content}</p>;
    }
    case 'quote':
      return <blockquote className="border-l-4 border-line-strong pl-[0.9em] italic text-muted">{content}</blockquote>;
    case 'code':
      return <pre className="overflow-x-auto rounded-lg bg-black/40 border border-line p-3 text-[0.8em] font-mono whitespace-pre">{content}</pre>;
    default:
      return <p className="whitespace-pre-wrap">{content}</p>;
  }
}

/** Runs of marked text, with the spoken word cut out of whichever runs it touches. */
function Spans({ spans, plain, active }: PaintProps & { spans: InlineSpan[] }): React.JSX.Element {
  return (
    <>
      {spans.map((span) => (
        <Span key={span.start} span={span} plain={plain} active={active} />
      ))}
    </>
  );
}

function Span({ span, plain, active }: PaintProps & { span: InlineSpan }): React.JSX.Element {
  const text = plain.slice(span.start, span.end);
  let body: React.ReactNode = text;

  if (active && active.start < span.end && active.end > span.start) {
    const from = Math.max(active.start, span.start) - span.start;
    const to = Math.min(active.end, span.end) - span.start;
    body = (
      <>
        {text.slice(0, from)}
        <span
          // The id goes on the first piece only: a word split by markup is still one word.
          id={active.start >= span.start ? ACTIVE_WORD_ID : undefined}
          className="bg-blue-600 text-white rounded-sm px-0.5 shadow-sm transition-all duration-75"
        >
          {text.slice(from, to)}
        </span>
        {text.slice(to)}
      </>
    );
  }

  if (span.code && !span.bold) body = <code className="font-mono text-[0.9em] bg-raised/70 rounded px-1">{body}</code>;
  if (span.italic) body = <em>{body}</em>;
  if (span.bold) body = <strong className="font-semibold text-fg">{body}</strong>;
  if (span.href) {
    body = (
      <a href={span.href} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline">
        {body}
      </a>
    );
  }

  return <span data-at={span.start}>{body}</span>;
}

/**
 * A press only counts if the pointer stayed put, lifted quickly, and left no
 * selection behind. That is what separates "play from here" from scrolling the
 * page, dragging across a phrase, or long-pressing to select.
 */
function isTap(event: React.PointerEvent<HTMLDivElement>, from: PointerStart): boolean {
  const travelled = Math.hypot(event.clientX - from.x, event.clientY - from.y);
  if (travelled > TAP_SLOP_PX) return false;
  if (event.timeStamp - from.time > TAP_MAX_MS) return false;

  const selection = window.getSelection();
  return !selection || selection.isCollapsed;
}

interface CaretPosition {
  node: Node;
  offset: number;
}

/**
 * Where in the document a screen coordinate falls.
 *
 * `caretPositionFromPoint` is the standard; Safari and older WebKit only ship
 * the older `caretRangeFromPoint`, so both are tried before giving up.
 */
function caretAt(x: number, y: number): CaretPosition | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };

  const position = doc.caretPositionFromPoint?.(x, y);
  if (position) return { node: position.offsetNode, offset: position.offset };

  const range = doc.caretRangeFromPoint?.(x, y);
  if (range) return { node: range.startContainer, offset: range.startOffset };

  return null;
}

/**
 * Translates a screen coordinate into a character offset in the plain text.
 *
 * The run the caret falls in knows where it starts; only the distance into
 * that run is measured, so block breaks and list markers never count.
 */
function characterOffsetAt(container: HTMLElement, x: number, y: number): number | null {
  const caret = caretAt(x, y);
  if (!caret || !container.contains(caret.node)) return null;

  const element = caret.node instanceof Element ? caret.node : caret.node.parentElement;
  const run = element?.closest<HTMLElement>('[data-at]');
  if (!run || !container.contains(run)) return null;

  const measure = document.createRange();
  measure.selectNodeContents(run);
  measure.setEnd(caret.node, caret.offset);

  return Number(run.dataset.at) + measure.toString().length;
}
