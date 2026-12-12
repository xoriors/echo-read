import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

import type { VideoPlayer, VideoPlayerFactory } from '../../../../application/ports/videoPlayer';
import { skipTarget } from '../../../../domain/videoFollow';
import type { VideoSegment } from '../../../../../shared/domain/videoSegments';

/** How often the playback position is read while the video plays. */
const POLL_MS = 500;

export interface VideoPlayerControls {
  /** Where the player is mounted; it stays in the page so it can be created on demand. */
  hostRef: RefObject<HTMLDivElement | null>;
  /** True once the reader has asked for the video. */
  open: boolean;
  playing: boolean;
  /** The playback position, or null before anything has played. */
  time: number | null;
  error: string | null;
  seek(seconds: number): void;
  playRange(start: number, end: number): void;
  close(): void;
}

interface Options {
  /** Changes whenever something else starts speaking, so the video stops. */
  pauseSignal?: number;
  /** The video started playing. */
  onPlay?: () => void;
  segments?: readonly VideoSegment[];
  autoSkip?: boolean;
}

/**
 * The embedded player, created only when the reader first asks to watch a
 * moment: no iframe costs anything for a reader who never does.
 */
export function useVideoPlayer(
  factory: VideoPlayerFactory | undefined,
  videoId: string,
  { pauseSignal, onPlay, segments = [], autoSkip = false }: Options,
): VideoPlayerControls {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<VideoPlayer | null>(null);
  const creating = useRef<Promise<VideoPlayer | null> | null>(null);
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onPlayRef = useRef(onPlay);
  onPlayRef.current = onPlay;

  const ensure = useCallback(async (): Promise<VideoPlayer | null> => {
    if (playerRef.current) return playerRef.current;
    if (!factory || !hostRef.current) return null;
    creating.current ??= factory(hostRef.current, videoId)
      .then((player) => {
        player.onStateChange((isPlaying) => {
          setPlaying(isPlaying);
          if (isPlaying) onPlayRef.current?.();
        });
        playerRef.current = player;
        return player;
      })
      .catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : 'Could not load the video.');
        creating.current = null;
        return null;
      });
    return creating.current;
  }, [factory, videoId]);

  const seek = useCallback(
    (seconds: number) => {
      setOpen(true);
      setError(null);
      void ensure().then((player) => {
        player?.seek(seconds);
        setTime(seconds);
      });
    },
    [ensure],
  );

  const playRange = useCallback(
    (start: number, end: number) => {
      setOpen(true);
      setError(null);
      void ensure().then((player) => {
        player?.playRange(start, end);
        setTime(start);
      });
    },
    [ensure],
  );

  const close = useCallback(() => {
    playerRef.current?.pause();
    setOpen(false);
  }, []);

  // A new video gets a new player.
  useEffect(
    () => () => {
      playerRef.current?.destroy();
      playerRef.current = null;
      creating.current = null;
      setOpen(false);
      setPlaying(false);
      setTime(null);
    },
    [videoId],
  );

  useEffect(() => {
    if (pauseSignal) playerRef.current?.pause();
  }, [pauseSignal]);

  const segmentsRef = useRef(segments);
  segmentsRef.current = segments;
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      const player = playerRef.current;
      if (!player) return;
      const now = player.currentTime();
      setTime(now);
      if (autoSkip) {
        const target = skipTarget(segmentsRef.current, now);
        if (target !== null) player.seek(target);
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [playing, autoSkip]);

  return { hostRef, open, playing, time, error, seek, playRange, close };
}
