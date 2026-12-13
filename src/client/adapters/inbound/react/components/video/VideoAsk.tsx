import React, { useState } from 'react';

import { MAX_VIDEO_QUESTION_LENGTH, type VideoQaTurn } from '../../../../../../shared/domain/videoQa';
import { Timestamp } from '../VideoNotesView';
import { NoteText } from './NoteText';

interface VideoAskProps {
  videoId: string;
  withHours: boolean;
  turns: readonly VideoQaTurn[];
  asking: boolean;
  error: string | null;
  /** Resolves true once answered; a failed question stays in the box to try again. */
  onAsk: (question: string) => Promise<boolean>;
  onSeek?: (seconds: number) => void;
}

/** Ask the video: a question box, and the answers with the moments they come from. */
export function VideoAsk({ videoId, withHours, turns, asking, error, onAsk, onSeek }: VideoAskProps): React.JSX.Element {
  const [question, setQuestion] = useState('');
  const submit = (): void => {
    const asked = question.trim();
    if (!asked || asking) return;
    void onAsk(asked).then((answered) => {
      // Only clear what was sent, not something typed while waiting.
      if (answered) setQuestion((current) => (current.trim() === asked ? '' : current));
    });
  };

  return (
    <section aria-label="Ask the video" className="rounded-xl border border-line bg-surface p-4">
      <h3 className="font-semibold text-fg mb-3">💬 Ask the video</h3>

      {turns.length > 0 && (
        <ol className="space-y-2 mb-3 max-h-[28rem] overflow-y-auto text-sm">
          {turns.map((turn) => (
            <li key={turn.at} className="space-y-2" data-from={turn.from}>
              <div className="rounded-lg bg-raised/50 px-3 py-2">
                <p className="text-xs text-subtle">You</p>
                <p className="text-fg">{turn.question}</p>
              </div>
              <div className="rounded-lg border border-line px-3 py-2">
                <p className="text-xs text-subtle">
                  EchoRead · {turn.from === 'notes' ? 'Answered from the notes' : 'Answered from the video'}
                </p>
                <p className={turn.covered ? 'text-fg' : 'text-muted'}>
                  <NoteText text={turn.answer} />
                </p>
                {turn.citations.length > 0 && (
                  <ul className="mt-1.5 space-y-1 text-muted">
                    {turn.citations.map((citation, index) => (
                      <li key={`${citation.t}-${index}`} className="flex gap-2 items-baseline">
                        <Timestamp videoId={videoId} seconds={citation.t} withHours={withHours} onSeek={onSeek} />
                        <span>{citation.quote}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}

      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <input
          type="text"
          value={question}
          maxLength={MAX_VIDEO_QUESTION_LENGTH}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Ask anything about this video…"
          aria-label="Question about the video"
          className="min-w-0 flex-grow px-3 py-2 rounded-lg bg-page border border-line-strong text-sm text-fg"
          disabled={asking}
        />
        <button
          type="submit"
          disabled={asking || !question.trim()}
          className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:opacity-50 hover:bg-blue-500"
        >
          {asking ? 'Asking…' : 'Ask'}
        </button>
      </form>
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
    </section>
  );
}
