import type { VideoNotes } from './videoNotes';

/** Where one part of a long video is in its analysis. */
export type VideoChunkState = 'pending' | 'running' | 'done' | 'failed';

export interface VideoChunkProgress {
  /** Seconds from the start of the video. */
  start: number;
  end: number;
  state: VideoChunkState;
}

/** How far an analysis has got, with the notes of the parts already done. */
export interface VideoProgress {
  videoId: string;
  durationSeconds: number | null;
  chunks: VideoChunkProgress[];
  /** The finished parts merged so far, or null before the first one is done. */
  partial: VideoNotes | null;
}

/** How closely the model looks at the video: `high` for slides and code. */
export type VideoDetailChoice = 'auto' | 'high';
