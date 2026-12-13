import React from 'react';

import type { SourceFormProps } from './SourceFormProps';
import { PrimaryButton, TEXT_INPUT_CLASS } from '../controls';
import { LoaderIcon } from '../icons';

/** youtube url in, notes from the video itself out, no local file path. */
export function VideoSourceForm({ controller, busy, canSubmit, onSubmit }: SourceFormProps): React.JSX.Element {
  return (
    <div className="space-y-4">
      <p className="text-chrome text-lg">
        Paste a YouTube video URL below to get detailed notes from the video itself: the main points,
        the details and the resources it mentions. Only public videos can be analyzed.
      </p>
      <div className="flex flex-col sm:flex-row items-center space-y-4 sm:space-y-0 sm:space-x-4">
        <input
          type="url"
          value={controller.form.url}
          onChange={(event) => controller.setUrl(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && onSubmit()}
          placeholder="https://www.youtube.com/watch?v=..."
          aria-label="Video URL"
          className={`flex-grow w-full ${TEXT_INPUT_CLASS}`}
          disabled={busy}
        />
        <PrimaryButton onClick={onSubmit} disabled={busy || !canSubmit} className="w-full sm:w-auto">
          {busy ? (
            <>
              <LoaderIcon />
              <span className="ml-2">Analyzing...</span>
            </>
          ) : (
            'Analyze & Read'
          )}
        </PrimaryButton>
      </div>
      <input
        type="text"
        value={controller.form.videoGoal}
        onChange={(event) => controller.setVideoGoal(event.target.value)}
        onKeyDown={(event) => event.key === 'Enter' && onSubmit()}
        placeholder="What do you want from this video? (optional), e.g. just the pricing"
        aria-label="What do you want from this video? (optional)"
        maxLength={300}
        className={`w-full ${TEXT_INPUT_CLASS}`}
        disabled={busy}
      />
      <label className="flex items-center gap-2 text-sm text-muted cursor-pointer">
        <input
          type="checkbox"
          checked={controller.form.videoDetail === 'high'}
          onChange={(event) => controller.setVideoDetail(event.target.checked ? 'high' : 'auto')}
          disabled={busy}
        />
        Lots of slides or code on screen (long videos look closer, which costs more)
      </label>
    </div>
  );
}
