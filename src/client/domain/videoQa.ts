import type { VideoQaTurn } from '../../shared/domain/videoQa';

/** Questions asked about each video, by video id. */
export type VideoQaHistory = Record<string, VideoQaTurn[]>;

export const EMPTY_VIDEO_QA: VideoQaHistory = {};

/** Videos whose questions are kept; the oldest asked about are dropped first. */
export const VIDEO_QA_LIMIT = 30;

function isTurn(value: unknown): value is VideoQaTurn {
  const turn = value as VideoQaTurn | null;
  return (
    typeof turn?.question === 'string' &&
    typeof turn.answer === 'string' &&
    typeof turn.at === 'number' &&
    Array.isArray(turn.citations) &&
    turn.citations.every((c) => typeof c?.t === 'number' && typeof c.quote === 'string')
  );
}

/** Anything that is not a well-formed turn is dropped. */
export function parseVideoQa(raw: unknown): VideoQaHistory {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return EMPTY_VIDEO_QA;
  const history: VideoQaHistory = {};
  for (const [videoId, turns] of Object.entries(raw)) {
    if (Array.isArray(turns)) history[videoId] = turns.filter(isTurn);
  }
  return history;
}

/** Adds a turn, keeping only the most recently used videos. */
export function addVideoQaTurn(history: VideoQaHistory, videoId: string, turn: VideoQaTurn): VideoQaHistory {
  const next: VideoQaHistory = { ...history, [videoId]: [...(history[videoId] ?? []), turn] };
  const lastAsked = (id: string): number => next[id].reduce((latest, t) => Math.max(latest, t.at), 0);
  const ids = Object.keys(next).sort((a, b) => lastAsked(b) - lastAsked(a));
  return Object.fromEntries(ids.slice(0, VIDEO_QA_LIMIT).map((id) => [id, next[id]]));
}

/**
 * Questions still waiting for an answer, counted per video, so a reply for
 * one video never ends the wait shown on another, or on a later question.
 */
export function countPendingAsk(pending: Readonly<Record<string, number>>, videoId: string, by: 1 | -1): Record<string, number> {
  const { [videoId]: count = 0, ...rest } = pending;
  return count + by > 0 ? { ...rest, [videoId]: count + by } : rest;
}
