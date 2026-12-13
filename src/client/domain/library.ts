import type { SourceKind } from '../../shared/domain/contentSource';
import type { GroundingSource } from '../../shared/domain/groundingSource';
import type { PaperBrief } from '../../shared/domain/paperBrief';
import type { OpenVideo } from './videoDocument';

/** Something the reader already opened, kept so they can return to it. */
export interface LibraryEntry {
  id: string;
  kind: SourceKind;
  title: string;
  /** Original web address, for `url` and `video` entries. */
  url?: string;
  /** Address the PDF was downloaded from, when it was not a local file. */
  pdfUrl?: string;
  text: string;
  sources: GroundingSource[];
  videoSource: GroundingSource | null;
  /** Kept whole, so reopening a paper shows its brief without another model call. */
  paper?: PaperBrief;
  /** Kept whole, so reopening a video shows its notes, player and questions. */
  video?: OpenVideo;
  createdAt: number;
}

export interface LibraryState {
  history: LibraryEntry[];
  readLater: LibraryEntry[];
}

/** Recent history is a convenience, not an archive — keep it short. */
export const HISTORY_LIMIT = 5;

export const EMPTY_LIBRARY: LibraryState = { history: [], readLater: [] };

/** Two entries describe the same material if they point at the same place. */
export function isSameMaterial(left: LibraryEntry, right: LibraryEntry): boolean {
  return (
    left.kind === right.kind &&
    left.title === right.title &&
    left.url === right.url &&
    left.pdfUrl === right.pdfUrl
  );
}

export function recordInHistory(state: LibraryState, entry: LibraryEntry): LibraryState {
  return { ...state, history: [entry, ...state.history].slice(0, HISTORY_LIMIT) };
}

/**
 * Saving the same article twice is not a duplicate row. A video saved again
 * after Re-analyze replaces its saved notes, keeping its place in the list.
 */
export function saveForLater(state: LibraryState, entry: LibraryEntry): LibraryState {
  const index = state.readLater.findIndex((saved) => isSameMaterial(saved, entry));
  if (index === -1) return { ...state, readLater: [entry, ...state.readLater] };
  const saved = state.readLater[index];
  if (!entry.video || saved.video?.analyzedAt === entry.video.analyzedAt) return state;
  const readLater = [...state.readLater];
  readLater[index] = { ...saved, text: entry.text, video: entry.video };
  return { ...state, readLater };
}
