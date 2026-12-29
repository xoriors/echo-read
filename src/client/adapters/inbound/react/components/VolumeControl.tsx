import React, { useEffect, useState } from 'react';

import { canSetVolume } from '../../../outbound/browser/browserApis';
import { useContainer } from '../ContainerContext';
import { useVolume } from '../hooks/useVolume';
import { SpeakerIcon, SpeakerMutedIcon } from './icons';

/** Asked once: the answer is the phone's, not the component's. */
let volumeWorks: Promise<boolean> | null = null;

/**
 * Mute button and volume slider, bound to the app-wide volume.
 *
 * Every instance drives the same setting, so the bar, the settings sheet and
 * the video player can each show one and they never disagree.
 */
export function VolumeControl({
  className = '',
  sliderClassName = 'w-24',
  buttonClassName = 'text-chrome hover:text-fg',
  showSlider = true,
}: {
  className?: string;
  sliderClassName?: string;
  buttonClassName?: string;
  showSlider?: boolean;
}): React.JSX.Element {
  const { volume } = useContainer();
  const { level, muted } = useVolume();
  // A slider that changes nothing is worse than none; muting works everywhere.
  const [adjustable, setAdjustable] = useState(true);
  useEffect(() => {
    void (volumeWorks ??= canSetVolume()).then(setAdjustable);
  }, []);
  const silent = muted || level === 0;
  const percent = Math.round(level * 100);

  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <button
        type="button"
        onClick={() => volume.toggleMute()}
        aria-label={silent ? 'Unmute' : 'Mute'}
        aria-pressed={silent}
        title={silent ? 'Unmute' : 'Mute'}
        className={`p-1 transition-colors ${buttonClassName}`}
      >
        {silent ? <SpeakerMutedIcon /> : <SpeakerIcon />}
      </button>
      {showSlider && adjustable && (
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          value={muted ? 0 : percent}
          onChange={(event) => volume.setLevel(Number(event.target.value) / 100)}
          aria-label="Volume"
          aria-valuetext={muted ? 'Muted' : `${percent}%`}
          title={muted ? 'Muted' : `Volume ${percent}%`}
          className={`h-2 bg-raised-hover rounded-lg appearance-none cursor-pointer accent-blue-500 ${sliderClassName}`}
        />
      )}
    </div>
  );
}
