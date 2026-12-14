/**
 * Asking questions of an open paper.
 *
 * Answers are grounded in the paper's text and cite it inline as `[S3.SS2]`,
 * the same section ids the brief uses, so a citation renders as a link to the
 * paper. An answer can also carry a diagram, written as a Mermaid flowchart
 * and drawn on the page as an editable sketch.
 */

export const PAPER_CHAT_ACTIONS = ['diagram', 'simple', 'numbers', 'weaknesses', 'implement'] as const;
export type PaperChatAction = (typeof PAPER_CHAT_ACTIONS)[number];

/** What each one-tap action is called on its button, and the question it asks. */
export const PAPER_CHAT_ACTION_INFO: Record<PaperChatAction, { label: string; question: string }> = {
  diagram: { label: 'Draw the method', question: 'Draw a diagram of how the method works, step by step.' },
  simple: { label: 'Explain it simply', question: 'Explain this paper simply, as if I am new to the field.' },
  numbers: { label: 'Key numbers', question: 'What are the key numbers and results, against which baselines?' },
  weaknesses: { label: 'Weaknesses', question: 'What are the weaknesses of this paper, and what is missing from it?' },
  implement: { label: 'How would I implement it?', question: 'How would I implement the core idea? Give me the steps and a short code sketch.' },
};

export function isPaperChatAction(value: unknown): value is PaperChatAction {
  return typeof value === 'string' && (PAPER_CHAT_ACTIONS as readonly string[]).includes(value);
}

export interface PaperDiagram {
  title: string;
  /** A Mermaid flowchart, e.g. `flowchart LR\n  A[Input] --> B[Model]`. */
  mermaid: string;
}

export interface PaperChatTurn {
  role: 'user' | 'assistant';
  /** For an answer: plain paragraphs, `- ` bullets, fenced code, inline `[S3.SS2]` citations. */
  text: string;
  /** Set on a question asked through a one-tap action. */
  action?: PaperChatAction;
  diagram?: PaperDiagram | null;
  /** Asked or answered with "Think harder": a stronger model at high effort. */
  deep?: boolean;
  /** Questions worth asking next, offered as one-tap chips. */
  followUps?: string[];
  /** ISO time the turn was added. */
  at: string;
}

/** Longest question accepted; a question is not a document. */
export const MAX_QUESTION_CHARACTERS = 2_000;

/** How many earlier turns are sent with a question, newest kept. */
export const MAX_CHAT_HISTORY_TURNS = 12;

/**
 * Inline citation marker: `[S3]`, `[S3.SS2]`, `[A1]`, `[S3.SS2.SSS1]`; several may share brackets, comma-separated.
 * LaTeXML numbers unnumbered headings with an `x` (`[Sx1]` for Acknowledgements
 * or Limitations, `[S2.SSx1]`), and those are cited like any other section.
 */
export const CITATION_PATTERN = /\[((?:[SA]x?\d+(?:\.S{1,3}x?\d+)*)(?:\s*,\s*[SA]x?\d+(?:\.S{1,3}x?\d+)*)*)\]/g;

/** A citation with the space before it, so a removed one takes its space along. */
const CITATION_WITH_SPACE = new RegExp(String.raw`\s?` + CITATION_PATTERN.source, 'g');

/** Horizontal whitespace, which a removed marker may take along; a line break it must leave. */
const HORIZONTAL_SPACE = /^[^\S\r\n]$/;

/** The question as asked, or the one-tap action's own wording. */
export function questionFor(question: string, action: PaperChatAction | undefined): string {
  return question.trim() || (action ? PAPER_CHAT_ACTION_INFO[action].question : '');
}

/** Splits an answer into text and citation pieces, so each piece can be rendered or spoken. */
export function splitCitations(text: string): Array<{ text: string } | { sectionIds: string[] }> {
  const pieces: Array<{ text: string } | { sectionIds: string[] }> = [];
  let last = 0;
  for (const match of text.matchAll(CITATION_PATTERN)) {
    if (match.index > last) pieces.push({ text: text.slice(last, match.index) });
    pieces.push({ sectionIds: match[1].split(',').map((id) => id.trim()) });
    last = match.index + match[0].length;
  }
  if (last < text.length) pieces.push({ text: text.slice(last) });
  return pieces;
}

/** Keeps only citations to sections that exist; an emptied marker disappears with its leading space. */
export function keepKnownCitations(text: string, known: ReadonlySet<string>): { text: string; dropped: number } {
  let dropped = 0;
  const cleanProse = (prose: string): string =>
    prose.replace(CITATION_WITH_SPACE, (marker, ids: string) => {
      const all = ids.split(',').map((id) => id.trim());
      const kept = all.filter((id) => known.has(id));
      dropped += all.length - kept.length;
      // The character matched before the bracket: kept as it was, unless the
      // marker goes and it is only a space. A newline before a citation is
      // structure (a paragraph break) and survives either way.
      const lead = marker.startsWith('[') ? '' : marker[0];
      if (kept.length === 0) return HORIZONTAL_SPACE.test(lead) ? '' : lead;
      return `${lead}[${kept.join(', ')}]`;
    });
  // Code is left as written: `state[A1]` in a sketch is an index, not a citation.
  const cleaned = text
    .split(CODE_SPANS)
    .map((piece, index) => (index % 2 === 1 ? piece : cleanProse(piece)))
    .join('');
  return { text: cleaned, dropped };
}

/** Fenced blocks (an unclosed one runs to the end) and inline code, captured so split keeps them. */
const CODE_SPANS = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/;

/**
 * The answer as it should be heard: no citation markers, and code replaced by
 * a pointer to the screen, since nobody wants a for-loop read aloud.
 */
export function chatAnswerScript(turn: PaperChatTurn): string {
  const withoutCode = turn.text.replace(/```[\s\S]*?(?:```|$)/g, ' A code sketch is shown on screen. ');
  const pieces = splitCitations(withoutCode);
  const isCitation = (index: number): boolean => index >= 0 && index < pieces.length && !('text' in pieces[index]);
  const spoken = pieces
    .map((piece, index) => {
      if (!('text' in piece)) return '';
      let text = piece.text;
      // Where emphasis wraps a citation, the space beside the citation goes
      // with it so the stars still touch their words: `**result [S3]**` and
      // `**[S3] result**` both become `**result**`. Anywhere else the space
      // stays, so `Alpha [S3]beta` keeps its two words apart.
      const after = pieces[index + 2];
      if (isCitation(index + 1) && after && 'text' in after && /^[*_]/.test(after.text)) text = text.replace(/[ \t]+$/, '');
      const before = pieces[index - 2];
      if (isCitation(index - 1) && before && 'text' in before && /(?:^|\s)[*_]+$/.test(before.text)) text = text.replace(/^[ \t]+/, '');
      return text;
    })
    .join('')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  const diagram = turn.diagram ? ` The diagram on screen, "${turn.diagram.title}", shows this.` : '';
  return `${spoken}${diagram}`.trim();
}
