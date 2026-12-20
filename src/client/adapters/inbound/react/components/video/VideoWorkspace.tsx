import React, { useMemo, useState } from 'react';

import type { VideoPlayerFactory } from '../../../../../application/ports/videoPlayer';
import { activeNoteAt } from '../../../../../domain/videoFollow';
import type { VideoChunkProgress } from '../../../../../../shared/domain/videoJobs';
import { notesLength, type VideoNotes } from '../../../../../../shared/domain/videoNotes';
import type { VideoQaTurn } from '../../../../../../shared/domain/videoQa';
import { useVideoPlayer } from '../../hooks/useVideoPlayer';
import { VideoNotesView } from '../VideoNotesView';
import { PlayerCard } from './PlayerCard';
import { SkipMap } from './SkipMap';
import { VideoAsk } from './VideoAsk';
import { VideoExport, type VideoExportTools } from './VideoExport';
import { VideoHeader, type VideoHeaderInfo } from './VideoHeader';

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
  /** Title, channel and where the notes came from; left out while they are being written. */
  header?: VideoHeaderInfo;
  /** Download, copy and save; left out while the notes are being written. */
  exportTools?: VideoExportTools;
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
  header,
  exportTools,
}: VideoWorkspaceProps): React.JSX.Element {
  const [autoSkip, setAutoSkip] = useState(false);
  const segments = useMemo(() => notes.segments ?? [], [notes.segments]);
  const player = useVideoPlayer(createPlayer, videoId, { pauseSignal, onPlay: onVideoPlay, segments, autoSkip });
  const length = durationSeconds ?? notesLength(notes);
  const onSeek = createPlayer ? player.seek : undefined;
  const active = player.open && player.time !== null ? activeNoteAt(notes, player.time) : null;

  const notesCard = (
    <div className="min-w-0 rounded-xl border border-line bg-surface p-5 sm:p-6 space-y-5">
      {header && <VideoHeader videoId={videoId} info={header} />}
      {notes.verdict && (
        <SkipMap
          verdict={notes.verdict}
          segments={segments}
          durationSeconds={length}
          onSeek={onSeek}
          playheadSeconds={player.open ? player.time : null}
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
    </div>
  );

  if (!createPlayer && !qa && !exportTools) return notesCard;

  // Wide screens: the notes on the left, the player, questions and export
  // beside them and kept in view. Narrow screens: the player first, then the
  // notes, then the rest; the aside dissolves so its parts can be reordered.
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_26rem] xl:grid-cols-[minmax(0,1fr)_minmax(30rem,38%)] items-start">
      <div className="order-2 lg:order-none min-w-0">{notesCard}</div>
      <aside className="contents lg:flex lg:flex-col lg:gap-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
        {createPlayer && (
          <div className={`order-1 lg:order-none ${player.open ? 'sticky top-0 z-20 lg:static' : ''}`}>
            <PlayerCard
              videoId={videoId}
              hostRef={player.hostRef}
              open={player.open}
              error={player.error}
              onStart={() => player.seek(player.time ?? 0)}
            />
          </div>
        )}
        {qa && (
          <div className="order-3 lg:order-none">
            <VideoAsk
              videoId={videoId}
              withHours={length >= 3600}
              turns={qa.turns}
              asking={qa.asking}
              error={qa.error}
              onAsk={qa.onAsk}
              onSeek={onSeek}
            />
          </div>
        )}
        {exportTools && (
          <div className="order-4 lg:order-none">
            <VideoExport tools={exportTools} />
          </div>
        )}
      </aside>
    </div>
  );
}
