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
  /** Bumped when the video changes; a player made for an older one is thrown away. */
  const generation = useRef(0);
  /** Bumped by every request and by Close; only the latest request may start playback. */
  const intent = useRef(0);
  /** The end of a section being played, so an auto-skip inside it keeps the stop. */
  const rangeEnd = useRef<number | null>(null);

  const ensure = useCallback(async (): Promise<VideoPlayer | null> => {
    if (playerRef.current) return playerRef.current;
    if (!factory || !hostRef.current) return null;
    const made = generation.current;
    creating.current ??= factory(hostRef.current, videoId)
      .then((player) => {
        if (made !== generation.current) {
          player.destroy();
          return null;
        }
        player.onStateChange((isPlaying) => {
          setPlaying(isPlaying);
          if (isPlaying) onPlayRef.current?.();
        });
        playerRef.current = player;
        return player;
      })
      .catch((caught: unknown) => {
        // A failure for a video the user has already left must not touch the new one.
        if (made !== generation.current) return null;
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
      const request = ++intent.current;
      void ensure().then((player) => {
        if (!player || request !== intent.current) return;
        rangeEnd.current = null;
        player.seek(seconds);
        setTime(seconds);
      });
    },
    [ensure],
  );

  const playRange = useCallback(
    (start: number, end: number) => {
      setOpen(true);
      setError(null);
      const request = ++intent.current;
      void ensure().then((player) => {
        if (!player || request !== intent.current) return;
        rangeEnd.current = end;
        player.playRange(start, end);
        setTime(start);
      });
    },
    [ensure],
  );

  const close = useCallback(() => {
    // A player still being made must not start playing once it is ready.
    intent.current += 1;
    playerRef.current?.pause();
    setOpen(false);
  }, []);

  // A new video gets a new player.
  useEffect(
    () => () => {
      generation.current += 1;
      intent.current += 1;
      rangeEnd.current = null;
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
        if (target === null) return;
        const end = rangeEnd.current;
        // Seeking would cancel a section's stop, so a skip inside one replays the rest of it.
        if (end === null) player.seek(target);
        else if (target < end) player.playRange(target, end);
        else {
          rangeEnd.current = null;
          player.pause();
        }
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [playing, autoSkip]);

  return { hostRef, open, playing, time, error, seek, playRange, close };
}
