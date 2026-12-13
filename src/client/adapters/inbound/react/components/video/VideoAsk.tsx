import React, { useState } from 'react';

import { MAX_VIDEO_QUESTION_LENGTH, type VideoQaTurn } from '../../../../../../shared/domain/videoQa';
import { Timestamp } from '../VideoNotesView';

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
    <section aria-label="Ask the video" className="mt-8 p-4 bg-raised/50 rounded-lg border border-line-strong">
      <h3 className="text-xl font-semibold text-secondary mb-3">Ask the video</h3>

      {turns.length > 0 && (
        <ol className="space-y-4 mb-4">
          {turns.map((turn) => (
            <li key={turn.at} className="space-y-1" data-from={turn.from}>
              <p className="font-semibold text-fg">{turn.question}</p>
              <p className={turn.covered ? 'text-fg' : 'text-muted'}>{turn.answer}</p>
              {turn.citations.length > 0 && (
                <ul className="text-sm text-muted space-y-1">
                  {turn.citations.map((citation, index) => (
                    <li key={`${citation.t}-${index}`}>
                      <Timestamp videoId={videoId} seconds={citation.t} withHours={withHours} onSeek={onSeek} />
                      {citation.quote}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-subtle">{turn.from === 'notes' ? 'Answered from the notes' : 'Answered from the video'}</p>
            </li>
          ))}
        </ol>
      )}

      <form
        className="flex flex-col sm:flex-row gap-2"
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
          placeholder="What was the conclusion on…?"
          aria-label="Question about the video"
          className="flex-grow px-3 py-2 rounded-lg bg-surface border border-line-strong text-fg"
          disabled={asking}
        />
        <button
          type="submit"
          disabled={asking || !question.trim()}
          className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold disabled:opacity-50 hover:bg-blue-500"
        >
          {asking ? 'Asking…' : 'Ask'}
        </button>
      </form>
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
    </section>
  );
}
