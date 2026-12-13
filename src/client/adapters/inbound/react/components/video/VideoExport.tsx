import React from 'react';

export interface VideoExportTools {
  markdownCopied: boolean;
  linkCopied: boolean;
  /** Shown only when the document has a link worth sharing. */
  onCopyLink?: () => void;
  onDownloadMarkdown: () => void;
  onCopyMarkdown: () => void;
  onDownloadText: () => void;
  onSaveForLater: () => void;
}

const BUTTON = 'px-2.5 py-1.5 rounded-md border border-line-strong text-sm text-secondary hover:text-fg hover:bg-raised';

/** Everything that takes the notes somewhere else. */
export function VideoExport({ tools }: { tools: VideoExportTools }): React.JSX.Element {
  return (
    <section aria-label="Export" className="rounded-xl border border-line bg-surface p-4">
      <h3 className="font-semibold text-fg mb-3">Export</h3>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={tools.onDownloadMarkdown} className={BUTTON} title="The notes as Markdown, with timestamp links">
          ⬇ Download .md
        </button>
        <button type="button" onClick={tools.onCopyMarkdown} className={BUTTON}>
          📋 {tools.markdownCopied ? 'Copied!' : 'Copy as Markdown'}
        </button>
        <button type="button" onClick={tools.onDownloadText} className={BUTTON} title="The notes as plain text">
          ⬇ Text
        </button>
        <button type="button" onClick={tools.onSaveForLater} className={BUTTON}>
          🔖 Read later
        </button>
        {tools.onCopyLink && (
          <button type="button" onClick={tools.onCopyLink} className={BUTTON} title="Copy a link that opens this video in EchoRead">
            🔗 {tools.linkCopied ? 'Copied!' : 'Copy link'}
          </button>
        )}
      </div>
    </section>
  );
}
