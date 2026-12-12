import React from 'react';

import {
  formatTimestamp,
  notesLength,
  safeVideoResourceUrl,
  youtubeTimeLink,
  type VideoNotes,
} from '../../../../../shared/domain/videoNotes';

interface VideoNotesViewProps {
  notes: VideoNotes;
  videoId: string;
  fontSize: number;
}

/** The video notes, every time is a link that opens the video at that second. */
export function VideoNotesView({ notes, videoId, fontSize }: VideoNotesViewProps): React.JSX.Element {
  // in a video of an hour or more every time shows hours
  const withHours = notesLength(notes) >= 3600;

  return (
    <div className="space-y-6 text-fg" style={{ fontSize: `${fontSize}px` }}>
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

      {notes.sections.map((section) => (
        <section key={section.start} className="space-y-2">
          <h3 className="text-xl font-semibold text-secondary">
            <Timestamp videoId={videoId} seconds={section.start} withHours={withHours} />
            {section.title}
          </h3>
          <ul className="space-y-1">
            {section.points.map((point, index) => (
              <li key={`${point.t}-${index}`}>
                <Timestamp videoId={videoId} seconds={point.t} withHours={withHours} />
                {point.text}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {notes.resources.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-xl font-semibold text-secondary">Resources</h3>
          <ul className="space-y-1">
            {notes.resources.map((resource, index) => {
              const url = safeVideoResourceUrl(resource.url);
              return (
                <li key={`${resource.t}-${index}`}>
                  <Timestamp videoId={videoId} seconds={resource.t} withHours={withHours} />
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

interface TimestampProps {
  videoId: string;
  seconds: number;
  withHours: boolean;
}

/** A real link, so middle click and copy link work like on any other link. */
function Timestamp({ videoId, seconds, withHours }: TimestampProps): React.JSX.Element {
  return (
    <a
      href={youtubeTimeLink(videoId, seconds)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-block mr-3 px-2 py-0.5 rounded bg-raised font-mono text-sm text-blue-400 hover:text-blue-300 hover:underline"
    >
      {formatTimestamp(seconds, withHours)}
    </a>
  );
}
