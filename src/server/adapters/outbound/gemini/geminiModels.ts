import type { ThinkingEffort } from '../../../application/ports/contentAnalyzer';

/**
 * Which Gemini models serve which job, best first.
 *
 * Each job gets its own chain because the jobs want different things: a
 * paper brief reads 100k tokens and has to reason over them, Discover ranking
 * is many short calls where speed and price matter most, and narration wants
 * the fastest voice that still sounds good.
 *
 * Every chain ends on a model that was known to answer when it was written, so
 * a retired or not-yet-enabled name (Gemini answers 404, and the fallback
 * skips ahead) degrades to the old behaviour instead of failing.
 *
 * Checked against Google's model and deprecation pages on 2026-12-09.
 */

export const TEXT_TASKS = ['reading', 'brief', 'ranking', 'study', 'chat'] as const;
export type TextTask = (typeof TEXT_TASKS)[number];

/** The last known-good text model: legacy, but still served. */
const TEXT_SAFETY_NET = 'gemini-2.5-flash';

/** Newest stable Flash, then the previous one, then the fast lite tier. */
const STRONG_CHAIN = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', TEXT_SAFETY_NET];

/**
 * Gemini 4 Hydrogen first: Google's recommended step up from 3.8 Flash and
 * the only Gemini 4 model on the free API tier. Used where one careful
 * answer matters more than volume. Neon and Carbon are paid-only; set
 * `GEMINI_BRIEF_MODELS` or `GEMINI_CHAT_MODELS` to use them.
 */
const DEEP_CHAIN = ['gemini-4-hydrogen', ...STRONG_CHAIN];

export const DEFAULT_TEXT_MODELS_BY_TASK: Readonly<Record<TextTask, readonly string[]>> = {
  /** Articles, PDFs, videos and pasted text, read aloud and explained. */
  reading: STRONG_CHAIN,
  /** Layered paper briefs over the full paper. */
  brief: DEEP_CHAIN,
  /** Scoring dozens of paper abstracts against the reader's interests. */
  ranking: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', TEXT_SAFETY_NET],
  /** Flashcards, quizzes and grading explanations. */
  study: STRONG_CHAIN,
  /** Questions about an open paper. */
  chat: DEEP_CHAIN,
};

/**
 * How hard each job thinks by default. Briefs are read once and kept, so
 * they get the most; ranking is a quick scoring pass. A model that does not
 * take a level is asked again without one.
 */
export const DEFAULT_THINKING_BY_TASK: Readonly<Record<TextTask, ThinkingEffort>> = {
  reading: 'low',
  brief: 'high',
  ranking: 'minimal',
  study: 'medium',
  chat: 'medium',
};

/**
 * Models for "Think harder" in the paper chat, at high effort: Gemini 4
 * Argon, Google's most capable model (paid tier only, about $0.25 a
 * question), then the chat's own chain. A key without billing gets a quota
 * error from Argon and falls through to Hydrogen. Overridden with
 * `GEMINI_DEEP_MODELS`, e.g. `gemini-4-carbon,gemini-4-hydrogen`.
 */
export const DEFAULT_DEEP_MODELS: readonly string[] = ['gemini-4-argon', ...DEEP_CHAIN];

/**
 * The 3.8 TTS models replace every earlier speech model, which Google has
 * scheduled for shutdown (dates: ai.google.dev/gemini-api/docs/deprecations,
 * where they are the earliest possible and have moved before). The lite one is built for fast, high-volume
 * synthesis, which is what narration is; the last entry is the old default,
 * kept only for as long as Google still serves it.
 */
export const DEFAULT_TTS_MODEL_CHAIN: readonly string[] = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
  'gemini-2.5-flash-preview-tts',
];

/** The environment variable that overrides one job's chain. */
export function textModelsVariable(task: TextTask): string {
  return `GEMINI_${task.toUpperCase()}_MODELS`;
}

/**
 * The chain for one job: its own override, else the shared
 * `GEMINI_TEXT_MODELS` override, else the defaults above.
 */
export function textModelsFor(
  task: TextTask,
  overrides: { byTask: Partial<Record<TextTask, readonly string[]>>; shared: readonly string[] },
): readonly string[] {
  const own = overrides.byTask[task];
  if (own && own.length > 0) return own;
  if (overrides.shared.length > 0) return overrides.shared;
  return DEFAULT_TEXT_MODELS_BY_TASK[task];
}
