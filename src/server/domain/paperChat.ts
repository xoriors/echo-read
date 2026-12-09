import { PAPER_CHAT_ACTION_INFO, type PaperChatAction, type PaperDiagram } from '../../shared/domain/paperChat';
import type { Prompt } from './prompts';

/**
 * The shape an answer about a paper is demanded in.
 *
 * Structured because an answer is more than prose: an optional diagram that
 * the page draws, and follow-up questions it offers as chips.
 */
export const PAPER_CHAT_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    diagramTitle: { type: 'string' },
    diagramMermaid: { type: 'string' },
    followUps: { type: 'array', items: { type: 'string' } },
  },
  required: ['answer', 'diagramTitle', 'diagramMermaid', 'followUps'],
} as const;

export interface RawPaperChatAnswer {
  answer?: unknown;
  diagramTitle?: unknown;
  diagramMermaid?: unknown;
  followUps?: unknown;
}

/** A diagram past this many lines is a wall, not a picture. */
const MAX_DIAGRAM_LINES = 60;

export interface PaperChatContext {
  title: string;
  authors: string[];
  abstract: string;
  /** Section-marked text, as the brief uses; absent when the paper is attached as a PDF. */
  sectionedText?: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  question: string;
  action?: PaperChatAction;
}

export function paperChatPrompt({ title, authors, abstract, sectionedText, history, question, action }: PaperChatContext): Prompt {
  const citing = sectionedText
    ? `The paper's text is above. Each section starts with a marker in square brackets holding its id, e.g. "[S3.SS2] 3.2 Methods".
Cite the sections that support each claim inline, right after the sentence, with the id in square brackets exactly as in the markers, e.g. "... beats the baseline by 4 points [S5.SS1]." Several ids go in one pair of brackets, comma-separated. Never invent an id; cite nothing rather than guess.`
    : `The paper is attached as a PDF. It has no section ids: do not write any square-bracket citations. You may name sections by their printed number in words, e.g. "in section 3.2".`;

  const drawing =
    action === 'diagram'
      ? 'This request is for a diagram: you must fill "diagramMermaid".'
      : 'Fill "diagramMermaid" only when the reader asks for a diagram, picture, figure, chart or flow; otherwise leave it and "diagramTitle" empty.';

  const conversation = history.length
    ? `Conversation so far, oldest first:\n${history.map((turn) => `${turn.role === 'user' ? 'Reader' : 'You'}: ${turn.text}`).join('\n\n')}\n\n`
    : '';

  return {
    systemInstruction: [
      'You answer questions about one research paper for a busy engineer who has read a brief of it.',
      'You answer from the paper. When the paper does not say, you say so plainly, and only then add your own view, marked as such ("Not in the paper:").',
      'You are concrete: name methods, baselines, datasets and numbers. You never invent results.',
      'You are concise: lead with the answer, then the support. Most answers are 60 to 200 words.',
    ].join(' '),
    // The paper comes first and the question last: every question about the
    // same paper then shares one long prefix, which Gemini can cache.
    userPrompt: `${sectionedText ? `Paper text:\n${sectionedText}\n\n` : ''}Answer the reader's question about this paper as JSON matching the supplied schema.

Title: ${title}
Authors: ${authors.join(', ') || 'unknown'}
Abstract: ${abstract || 'not available'}

Fields:
- "answer": the answer. Plain paragraphs separated by blank lines; "- " at the start of a line for a bullet; no other Markdown, no headings, no bold. Mathematics in words, not LaTeX. If code helps (for example when asked how to implement something), include one short sketch in a fenced block with its language, e.g. \`\`\`python, and use Rust if the reader asks for Rust.
- "diagramTitle" and "diagramMermaid": ${drawing} The diagram is a Mermaid flowchart: the first line is "flowchart LR" or "flowchart TD"; at most 15 nodes; node ids are short letters or words; every label is in double quotes inside brackets, e.g. A["Encoder"] --> B["Decoder"]; edge labels go as -- "label" -->; subgraphs are allowed; no styling, classes, click handlers or comments. The answer should then explain the diagram in a few sentences.
- "followUps": 3 short questions the reader might ask next about this paper, each under 12 words.

${citing}

${conversation}Reader's question: ${question}`.trim(),
  };
}

/**
 * The diagram, if the model drew a usable one.
 *
 * Only flowcharts are accepted: they are what the page can turn into an
 * editable sketch. Code fences the model wrapped around it are removed.
 */
export function diagramFrom(title: unknown, mermaid: unknown): PaperDiagram | null {
  if (typeof mermaid !== 'string') return null;
  const source = mermaid
    .trim()
    .replace(/^```(?:mermaid)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
  if (!/^(?:flowchart|graph)\s+(?:LR|RL|TD|TB|BT)\b/.test(source)) return null;
  if (source.split('\n').length > MAX_DIAGRAM_LINES) return null;
  return { title: (typeof title === 'string' && title.trim()) || 'Diagram', mermaid: source };
}

/** The question as asked, or the one-tap action's own wording. */
export function questionFor(question: string, action: PaperChatAction | undefined): string {
  return question.trim() || (action ? PAPER_CHAT_ACTION_INFO[action].question : '');
}
