import React, { type RefObject } from 'react';

import type { SourceKind } from '../../../../../shared/domain/contentSource';
import type { GroundingSource } from '../../../../../shared/domain/groundingSource';
import type { ReadMode } from '../../../../../shared/domain/readMode';
import type { VideoPlayerFactory } from '../../../../application/ports/videoPlayer';
import { analyzedLabel, type OpenVideo } from '../../../../domain/videoDocument';
import { ToolbarButton } from './controls';
import { HighlightedText } from './HighlightedText';
import { BookmarkIcon, DownloadIcon, LinkIcon } from './icons';
import { VideoWorkspace, type VideoQaProps } from './video/VideoWorkspace';

/** What only an analysed video's panel needs. */
export interface VideoPanelTools {
  createPlayer?: VideoPlayerFactory;
  pauseSignal?: number;
  onVideoPlay?: () => void;
  qa?: VideoQaProps;
  busy: boolean;
  markdownCopied: boolean;
  onReanalyze: () => void;
  onDownloadMarkdown: () => void;
  onCopyMarkdown: () => void;
}

interface DocumentPanelProps {
  text: string;
  sources: GroundingSource[];
  videoSource: GroundingSource | null;
  video: OpenVideo | null;
  videoTools?: VideoPanelTools;
  kind: SourceKind;
  readMode: ReadMode;
  progress: number;
  highlight: boolean;
  tapToSeek: boolean;
  fontSize: number;
  shareableLink: string | null;
  linkCopied: boolean;
  textRef: RefObject<HTMLParagraphElement | null>;
  onCopyLink: () => void;
  onSaveForLater: () => void;
  onDownload: () => void;
  onSeekToCharacter: (characterIndex: number) => void;
}

/** The opened document: text, share/save/download, and optional citations. */
export function DocumentPanel({
  text,
  sources,
  videoSource,
  video,
  videoTools,
  kind,
  readMode,
  progress,
  highlight,
  tapToSeek,
  fontSize,
  shareableLink,
  linkCopied,
  textRef,
  onCopyLink,
  onSaveForLater,
  onDownload,
  onSeekToCharacter,
}: DocumentPanelProps): React.JSX.Element {
  // a video with notes shows the notes with links, anything else shows the text
  const showNotes = video !== null;

  return (
    <div className="bg-surface p-6 sm:p-8 rounded-2xl shadow-2xl mb-8">
      {videoSource && (
        <div className="mb-6 p-4 bg-raised/50 rounded-lg border border-line-strong">
          <h3 className="text-xl font-semibold text-secondary mb-1">Analyzing Video:</h3>
          <SourceLink source={videoSource} className="break-all" />
          {video && (
            <div className="flex flex-wrap items-center gap-2 mt-2 text-sm text-muted">
              {video.channel && <span>{video.channel}</span>}
              <span
                data-testid="analysis-origin"
                className="px-2 py-0.5 rounded-full bg-surface border border-line-strong"
                title={video.cached ? 'These notes were saved earlier; no new analysis was paid for.' : undefined}
              >
                {video.cached ? 'From cache' : 'Fresh analysis'}
                {analyzedLabel(video.analyzedAt) && ` · ${analyzedLabel(video.analyzedAt)}`}
              </span>
              {videoTools && (
                <button
                  type="button"
                  onClick={videoTools.onReanalyze}
                  disabled={videoTools.busy}
                  className="px-2 py-0.5 rounded-full border border-line-strong hover:bg-surface disabled:opacity-50"
                >
                  ↻ Re-analyze
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start mb-4 border-b border-line pb-2 gap-4">
        <h2 className="text-3xl font-bold text-fg break-words">{documentTitle(kind, readMode)}</h2>
        <div className="flex flex-wrap gap-2 mt-1 sm:mt-0">
          {shareableLink && (
            <ToolbarButton onClick={onCopyLink} title="Copy a link that opens this source in EchoRead" active={linkCopied}>
              <LinkIcon />
              <span>{linkCopied ? 'Copied!' : 'Copy Link'}</span>
            </ToolbarButton>
          )}
          <ToolbarButton onClick={onSaveForLater} title="Save to Read Later">
            <BookmarkIcon />
            <span className="hidden sm:inline">Read Later</span>
          </ToolbarButton>
          <ToolbarButton onClick={onDownload} title="Download as Text File">
            <DownloadIcon />
            <span>Download Text</span>
          </ToolbarButton>
          {video && videoTools && (
            <>
              <ToolbarButton onClick={videoTools.onDownloadMarkdown} title="Download the notes as Markdown, with timestamp links">
                <DownloadIcon />
                <span>Download .md</span>
              </ToolbarButton>
              <ToolbarButton onClick={videoTools.onCopyMarkdown} title="Copy the notes as Markdown" active={videoTools.markdownCopied}>
                <span>{videoTools.markdownCopied ? 'Copied!' : 'Copy as Markdown'}</span>
              </ToolbarButton>
            </>
          )}
        </div>
      </div>

      {/* `title` is hover-only, so touch users need the hint on the page. */}
      {tapToSeek && !showNotes && <p className="text-sm text-subtle mb-3">Tap any word to play from there.</p>}

      {showNotes ? (
        <VideoWorkspace
          notes={video.notes}
          videoId={video.videoId}
          durationSeconds={video.durationSeconds}
          fontSize={fontSize}
          createPlayer={videoTools?.createPlayer}
          pauseSignal={videoTools?.pauseSignal}
          onVideoPlay={videoTools?.onVideoPlay}
          qa={videoTools?.qa}
        />
      ) : (
        <HighlightedText
          ref={textRef}
          text={text}
          progress={progress}
          highlight={highlight}
          fontSize={fontSize}
          tapToSeek={tapToSeek}
          onSeekToCharacter={onSeekToCharacter}
        />
      )}

      {sources.length > 0 && (
        <div className="mt-6">
          <h3 className="text-xl font-semibold text-secondary mb-2">Sources:</h3>
          <ul className="list-disc list-inside space-y-1">
            {sources.map((source) => (
              <li key={source.uri} className="text-lg">
                <SourceLink source={source} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function SourceLink({ source, className = '' }: { source: GroundingSource; className?: string }): React.JSX.Element {
  return (
    <a
      href={source.uri}
      target="_blank"
      rel="noopener noreferrer"
      className={`text-blue-400 hover:text-blue-300 hover:underline transition ${className}`}
    >
      {source.title || source.uri}
    </a>
  );
}

function documentTitle(kind: SourceKind, readMode: ReadMode): string {
  if (kind === 'video') return 'Video Analysis';

  const prefix = kind === 'pdf' ? 'PDF ' : '';
  if (readMode === 'short') return `${prefix}Summary`;
  if (readMode === 'long') return `${prefix}In-Depth Summary`;
  return kind === 'pdf' ? 'PDF Content' : 'Article';
}
