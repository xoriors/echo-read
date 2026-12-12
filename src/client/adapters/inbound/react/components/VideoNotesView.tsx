import React, { useEffect, useRef } from 'react';

import {
  formatTimestamp,
  notesLength,
  safeVideoResourceUrl,
  youtubeTimeLink,
  type VideoNotes,
  type VideoPoint,
} from '../../../../../shared/domain/videoNotes';
import type { VideoChunkProgress } from '../../../../../shared/domain/videoJobs';
import { FOLLOW_PAUSE_AFTER_SCROLL_MS, type ActiveNote } from '../../../../domain/videoFollow';

interface VideoNotesViewProps {
  notes: VideoNotes;
  videoId: string;
  fontSize: number;
  /** The real length, when known; decides whether times show hours. */
  durationSeconds?: number | null;
  /** Plays a moment in the page. Without it, times open YouTube. */
  onSeek?: (seconds: number) => void;
  /** Plays one section, stopping at its end. */
  onPlaySection?: (start: number, end: number) => void;
  /** What the video is playing now, highlighted and kept in view. */
  active?: ActiveNote | null;
  /** Parts of a long video still being analysed, shown as placeholders. */
  pending?: readonly VideoChunkProgress[];
}

/** The video notes, every time is a link that opens the video at that second. */
export function VideoNotesView({
  notes,
  videoId,
  fontSize,
  durationSeconds = null,
  onSeek,
  onPlaySection,
  active = null,
  pending = [],
}: VideoNotesViewProps): React.JSX.Element {
  // in a video of an hour or more every time shows hours
  const withHours = (durationSeconds ?? notesLength(notes)) >= 3600;
  const time = (seconds: number): React.JSX.Element => (
    <Timestamp videoId={videoId} seconds={seconds} withHours={withHours} onSeek={onSeek} />
  );
  const activeRef = useFollowAlong(active);
  const waiting = pending.filter((chunk) => chunk.state !== 'done');

  return (
    <div className="space-y-6 text-fg" style={{ fontSize: `${fontSize}px` }}>
      {notes.focus && (
        <section aria-label="What you asked for" className="p-4 rounded-lg border border-blue-500/40 bg-blue-500/15">
          <h3 className="text-xl font-semibold text-secondary mb-2">What you asked for: {notes.focus.goal}</h3>
          {notes.focus.points.length > 0 ? (
            <ul className="space-y-1">
              {notes.focus.points.map((point, index) => (
                <li key={`${point.t}-${index}`}>
                  {time(point.t)}
                  {point.text}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted">The video does not seem to cover this.</p>
          )}
        </section>
      )}

      {notes.tldr.length > 0 && (
        <div className="p-4 bg-raised/50 rounded-lg border border-line-strong">
          <h3 className="text-xl font-semibold text-secondary mb-2">TL;DR</h3>
          <ul className="list-disc list-inside space-y-1">
            {notes.tldr.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        </div>
      )}

      {notes.sections.map((section, sectionIndex) => {
        const isActive = active?.section === sectionIndex;
        return (
          <section
            key={section.start}
            ref={isActive ? activeRef : undefined}
            data-active={isActive ? 'true' : undefined}
            className={`space-y-2 rounded-lg transition-colors ${isActive ? 'bg-blue-500/15 ring-1 ring-blue-500/40 -mx-2 px-2 py-1' : ''}`}
          >
            <h3 className="text-xl font-semibold text-secondary flex flex-wrap items-center gap-y-1">
              {time(section.start)}
              <span className="mr-3">{section.title}</span>
              {onPlaySection && (
                <button
                  type="button"
                  onClick={() => onPlaySection(section.start, section.end)}
                  title={`Play ${formatTimestamp(section.start, withHours)}–${formatTimestamp(section.end, withHours)}`}
                  className="text-sm font-normal px-2 py-0.5 rounded border border-line-strong text-muted hover:text-fg hover:bg-raised"
                >
                  ▶ Play section
                </button>
              )}
            </h3>
            <ul className="space-y-1">
              {section.points.map((point: VideoPoint, index) => (
                <li
                  key={`${point.t}-${index}`}
                  data-active={isActive && active?.point === index ? 'true' : undefined}
                  className={isActive && active?.point === index ? 'font-semibold' : undefined}
                >
                  {time(point.t)}
                  {point.text}
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {waiting.map((chunk) => (
        <p
          key={`pending-${chunk.start}`}
          data-pending={chunk.state}
          className={`p-3 rounded-lg border border-dashed border-line-strong text-muted ${chunk.state === 'running' ? 'animate-pulse' : ''}`}
        >
          {chunk.state === 'failed' ? 'Could not analyze' : chunk.state === 'running' ? 'Analyzing' : 'Waiting to analyze'}{' '}
          {formatTimestamp(chunk.start, withHours)}–{formatTimestamp(chunk.end, withHours)}…
        </p>
      ))}

      {notes.resources.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-xl font-semibold text-secondary">Resources</h3>
          <ul className="space-y-1">
            {notes.resources.map((resource, index) => {
              const url = safeVideoResourceUrl(resource.url);
              return (
                <li key={`${resource.t}-${index}`}>
                  {time(resource.t)}
                  {url ? (
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-400 hover:text-blue-300 hover:underline break-all"
                    >
                      {resource.label}
                    </a>
                  ) : (
                    resource.label
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * Keeps the playing section in view, unless the reader scrolled in the last
 * few seconds: then they are reading something else and are left alone.
 */
function useFollowAlong(active: ActiveNote | null): React.RefObject<HTMLElement | null> {
  const ref = useRef<HTMLElement | null>(null);
  const lastManualScroll = useRef(0);

  useEffect(() => {
    const mark = (): void => {
      lastManualScroll.current = Date.now();
    };
    window.addEventListener('wheel', mark, { passive: true });
    window.addEventListener('touchmove', mark, { passive: true });
    return () => {
      window.removeEventListener('wheel', mark);
      window.removeEventListener('touchmove', mark);
    };
  }, []);

  const section = active?.section ?? null;
  useEffect(() => {
    if (section === null || !ref.current) return;
    if (Date.now() - lastManualScroll.current < FOLLOW_PAUSE_AFTER_SCROLL_MS) return;
    ref.current.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }, [section]);

  return ref;
}

interface TimestampProps {
  videoId: string;
  seconds: number;
  withHours: boolean;
  onSeek?: (seconds: number) => void;
}

/**
 * A real link, so middle click, ctrl click and copy link work like on any
 * other link. A plain click plays the moment in the page instead, when it can.
 */
export function Timestamp({ videoId, seconds, withHours, onSeek }: TimestampProps): React.JSX.Element {
  return (
    <a
      href={youtubeTimeLink(videoId, seconds)}
      target="_blank"
      rel="noopener noreferrer"
      data-seconds={seconds}
      onClick={(event) => {
        if (!onSeek || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onSeek(seconds);
      }}
      className="inline-block mr-3 px-2 py-0.5 rounded bg-raised font-mono text-sm text-blue-400 hover:text-blue-300 hover:underline"
    >
      {formatTimestamp(seconds, withHours)}
    </a>
  );
}
