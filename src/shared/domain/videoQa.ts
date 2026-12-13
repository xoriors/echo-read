/** Questions asked about one video, and the answers with the moments they come from. */

/** A moment of the video an answer rests on. */
export interface VideoCitation {
  /** Seconds from the start. */
  t: number;
  /** What is said or shown there, briefly. */
  quote: string;
}

/** Where an answer was found: the saved notes (cheap) or the video itself. */
export type AnswerSource = 'notes' | 'video';

export interface VideoAnswer {
  answer: string;
  /** False when the video does not cover the question; the answer then says so. */
  covered: boolean;
  citations: VideoCitation[];
  from: AnswerSource;
}

/** One question and its answer, as the reader saw them. */
export interface VideoQaTurn extends VideoAnswer {
  question: string;
  /** When it was asked, in milliseconds since the epoch. */
  at: number;
}

/** The longest question worth sending. */
export const MAX_VIDEO_QUESTION_LENGTH = 500;

/** The words shown when the video has nothing on a question. */
export const NOT_COVERED_ANSWER = "The video doesn't cover this.";
