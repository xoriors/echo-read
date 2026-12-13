import React, { useMemo, useState } from 'react';

import type { VideoPlayerFactory } from '../../../../../application/ports/videoPlayer';
import { activeNoteAt } from '../../../../../domain/videoFollow';
import type { VideoChunkProgress } from '../../../../../../shared/domain/videoJobs';
import { notesLength, type VideoNotes } from '../../../../../../shared/domain/videoNotes';
import type { VideoQaTurn } from '../../../../../../shared/domain/videoQa';
import { useVideoPlayer } from '../../hooks/useVideoPlayer';
import { VideoNotesView } from '../VideoNotesView';
import { MiniPlayer } from './MiniPlayer';
import { SkipMap } from './SkipMap';
import { VideoAsk } from './VideoAsk';

export interface VideoQaProps {
  turns: readonly VideoQaTurn[];
  asking: boolean;
  error: string | null;
  onAsk: (question: string) => Promise<boolean>;
}

interface VideoWorkspaceProps {
  notes: VideoNotes;
  videoId: string;
  durationSeconds: number | null;
  fontSize: number;
  /** Makes the embedded player; without it every time opens YouTube. */
  createPlayer?: VideoPlayerFactory;
  /** Changes when narration starts, so the video stops. */
  pauseSignal?: number;
  /** The video started playing, so narration should stop. */
  onVideoPlay?: () => void;
  /** Parts of a long video still on their way. */
  pending?: readonly VideoChunkProgress[];
  /** Ask the video; left out while the notes are still being written. */
  qa?: VideoQaProps;
}

/**
 * Everything about one analysed video: the verdict and skip map, the notes,
 * questions, and the embedded player every time in them plays in.
 */
export function VideoWorkspace({
  notes,
  videoId,
  durationSeconds,
  fontSize,
  createPlayer,
  pauseSignal,
  onVideoPlay,
  pending,
  qa,
}: VideoWorkspaceProps): React.JSX.Element {
  const [autoSkip, setAutoSkip] = useState(false);
  const segments = useMemo(() => notes.segments ?? [], [notes.segments]);
  const player = useVideoPlayer(createPlayer, videoId, { pauseSignal, onPlay: onVideoPlay, segments, autoSkip });
  const length = durationSeconds ?? notesLength(notes);
  const onSeek = createPlayer ? player.seek : undefined;
  const active = player.open && player.time !== null ? activeNoteAt(notes, player.time) : null;

  return (
    <>
      {notes.verdict && (
        <SkipMap
          verdict={notes.verdict}
          segments={segments}
          durationSeconds={length}
          onSeek={onSeek}
          autoSkip={autoSkip}
          onAutoSkipChange={createPlayer && segments.some((s) => s.kind !== 'content') ? setAutoSkip : undefined}
        />
      )}
      <VideoNotesView
        notes={notes}
        videoId={videoId}
        fontSize={fontSize}
        durationSeconds={durationSeconds}
        onSeek={onSeek}
        onPlaySection={createPlayer ? player.playRange : undefined}
        active={active}
        pending={pending}
      />
      {qa && (
        <VideoAsk
          videoId={videoId}
          withHours={length >= 3600}
          turns={qa.turns}
          asking={qa.asking}
          error={qa.error}
          onAsk={qa.onAsk}
          onSeek={onSeek}
        />
      )}
      {createPlayer && <MiniPlayer hostRef={player.hostRef} open={player.open} error={player.error} onClose={player.close} />}
    </>
  );
}
