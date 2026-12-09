import React, { type ReactNode, type RefObject } from 'react';

import {
  TAKEAWAY_GROUPS,
  TAKEAWAY_GROUP_LABEL,
  authorLine,
  sectionById,
  sectionLabel,
  type BriefLayer,
  type BriefPoint,
  type PaperBrief,
  type PaperSection,
} from '../../../../../shared/domain/paperBrief';
import type { PaperChatTurn } from '../../../../../shared/domain/paperChat';
import { ToolbarButton } from './controls';
import { HighlightedText } from './HighlightedText';
import { PaperChat } from './papers/PaperChat';
import { BookmarkIcon, DownloadIcon, LinkIcon, LoaderIcon, PlayIcon } from './icons';

/**
 * What the player is reading, shown word by word while it reads.
 *
 * The layers on the page are rich (citations, groups, folds), while the
 * narration is one plain script. Mapping speech progress onto the rich view
 * would be fragile, so the script itself is shown, and highlighting, tap to
 * play and auto-scroll work on it exactly as on any other document.
 */
export interface ReadAlong {
  /** What is being read, e.g. `TL;DR` or `Answer`. */
  label: string;
  /** Shown above the brief for a layer, above the chat for an answer. */
  placement: 'top' | 'chat';
  text: string;
  progress: number;
  highlight: boolean;
  tapToSeek: boolean;
  textRef: RefObject<HTMLParagraphElement | null>;
  onSeekToCharacter: (characterIndex: number) => void;
}

interface PaperPanelProps {
  brief: PaperBrief;
  /** The layer the player holds now, so its button reads as current. */
  loadedLayer: BriefLayer | null;
  /** True while the loaded layer's speech is being made, before it plays. */
  preparing: boolean;
  /** Set while a layer is being listened to. */
  readAlong: ReadAlong | null;
  /** The chat answer the player holds (by its time), if any. */
  listeningTo: string | null;
  onListenAnswer: (turn: PaperChatTurn) => void;
  fontSize: number;
  linkCopied: boolean;
  onListen: (layer: BriefLayer) => void;
  onCopyLink: () => void;
  onSaveForLater: () => void;
  onDownload: () => void;
}

/**
 * A paper as a stack of layers, shallowest first.
 *
 * Each layer is complete on its own, so a reader can stop at the TL;DR, the
 * summary or the takeaways. Section-by-section notes and key terms are folded
 * away because they are for looking things up, not for reading through.
 */
export function PaperPanel({
  brief,
  loadedLayer,
  preparing,
  readAlong,
  listeningTo,
  onListenAnswer,
  fontSize,
  linkCopied,
  onListen,
  onCopyLink,
  onSaveForLater,
  onDownload,
}: PaperPanelProps): React.JSX.Element {
  const { paper } = brief;
  const bodyStyle = { fontSize: `${Math.max(15, Math.round(fontSize * 0.9))}px` };

  return (
    <article className="bg-surface p-6 sm:p-8 rounded-2xl shadow-2xl mb-8 space-y-8" aria-label="Paper brief">
      <header className="space-y-3 border-b border-line pb-5">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="tracking-wider font-bold bg-raised px-2 py-1 rounded">arXiv {paper.arxivId}{paper.version ? `v${paper.version}` : ''}</span>
          {paper.primaryCategory && <span className="bg-raised px-2 py-1 rounded">{paper.primaryCategory}</span>}
          {paper.published && <span>{formatDate(paper.published)}</span>}
        </div>
        <h2 className="text-3xl font-bold text-fg break-words">{paper.title}</h2>
        {paper.authors.length > 0 && (
          <p className="text-lg text-chrome" title={paper.authors.join(', ')}>
            {paper.authors.length > 6 ? authorLine(paper.authors) : paper.authors.join(', ')}
          </p>
        )}
        <nav className="flex flex-wrap gap-x-4 gap-y-1 text-lg" aria-label="Paper links">
          <ExternalLink href={paper.absUrl}>arXiv</ExternalLink>
          <ExternalLink href={paper.pdfUrl}>PDF</ExternalLink>
          {paper.htmlUrl && <ExternalLink href={paper.htmlUrl}>HTML</ExternalLink>}
          {paper.codeUrl && <ExternalLink href={paper.codeUrl}>Code</ExternalLink>}
        </nav>
        <div className="flex flex-wrap gap-2 pt-1">
          <ListenButton layer="briefing" loadedLayer={loadedLayer} preparing={preparing} onListen={onListen} primary>
            Listen to briefing
          </ListenButton>
          <ToolbarButton onClick={onCopyLink} title="Copy the arXiv link" active={linkCopied}>
            <LinkIcon />
            <span>{linkCopied ? 'Copied!' : 'Copy Link'}</span>
          </ToolbarButton>
          <ToolbarButton onClick={onSaveForLater} title="Save to Read Later">
            <BookmarkIcon />
            <span className="hidden sm:inline">Read Later</span>
          </ToolbarButton>
          <ToolbarButton onClick={onDownload} title="Download the brief as Markdown">
            <DownloadIcon />
            <span>Markdown</span>
          </ToolbarButton>
        </div>
      </header>

      {readAlong?.placement === 'top' && <ReadAlongPanel readAlong={readAlong} fontSize={fontSize} />}

      <Layer title="TL;DR" layer="tldr" loadedLayer={loadedLayer} preparing={preparing} onListen={onListen}>
        <p className="text-fg font-medium leading-relaxed bg-raised/50 border-l-4 border-blue-500 rounded-r-lg p-4" style={bodyStyle}>
          {brief.tldr}
        </p>
      </Layer>

      <Layer title="Summary" layer="summary" loadedLayer={loadedLayer} preparing={preparing} onListen={onListen}>
        <p className="text-secondary leading-relaxed" style={bodyStyle}>
          {brief.summary}
        </p>
      </Layer>

      {TAKEAWAY_GROUPS.some((group) => brief[group].length > 0) && (
        <Layer title="Takeaways" layer="takeaways" loadedLayer={loadedLayer} preparing={preparing} onListen={onListen}>
          <div className="space-y-5">
            {TAKEAWAY_GROUPS.filter((group) => brief[group].length > 0).map((group) => (
              <div key={group}>
                <h4 className="text-lg font-semibold text-chrome mb-2">{TAKEAWAY_GROUP_LABEL[group]}</h4>
                <ul className="list-disc pl-6 space-y-2 text-secondary" style={bodyStyle}>
                  {brief[group].map((point, index) => (
                    <li key={index}>
                      {point.text} <Citations brief={brief} point={point} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Layer>
      )}

      {brief.sectionNotes.length > 0 && (
        <Layer title="Section by section" layer="sections" loadedLayer={loadedLayer} preparing={preparing} onListen={onListen}>
          <div className="space-y-2">
            {brief.sectionNotes.map((note, index) => {
              const section = note.sectionId ? sectionById(brief, note.sectionId) : undefined;
              return (
                <details key={`${note.sectionId}-${index}`} className="group bg-raised/40 rounded-lg border border-line">
                  <summary className="cursor-pointer select-none px-4 py-3 text-lg font-semibold text-fg flex items-center justify-between gap-3">
                    <span>{section ? sectionLabel(section) : note.heading}</span>
                    <span className="text-subtle text-sm group-open:hidden">{note.points.length} notes</span>
                  </summary>
                  <div className="px-4 pb-4 space-y-3">
                    <ul className="list-disc pl-6 space-y-1 text-secondary" style={bodyStyle}>
                      {note.points.map((point, pointIndex) => (
                        <li key={pointIndex}>{point}</li>
                      ))}
                    </ul>
                    {section && (
                      <ExternalLink href={section.url} className="text-base">
                        Read this section in the paper
                      </ExternalLink>
                    )}
                  </div>
                </details>
              );
            })}
          </div>
        </Layer>
      )}

      {brief.keyTerms.length > 0 && (
        <details className="bg-raised/40 rounded-lg border border-line">
          <summary className="cursor-pointer select-none px-4 py-3 text-xl font-semibold text-fg">
            Key terms ({brief.keyTerms.length})
          </summary>
          <dl className="px-4 pb-4 space-y-3">
            {brief.keyTerms.map((term) => {
              const section = term.sectionId ? sectionById(brief, term.sectionId) : undefined;
              return (
                <div key={term.term}>
                  <dt className="font-semibold text-fg">{term.term}</dt>
                  <dd className="text-secondary">
                    {term.definition}{' '}
                    {section && <CitationLink href={section.url}>{section.number || section.title}</CitationLink>}
                  </dd>
                </div>
              );
            })}
          </dl>
        </details>
      )}

      {brief.sections.length > 0 && (
        <details className="bg-raised/40 rounded-lg border border-line">
          <summary className="cursor-pointer select-none px-4 py-3 text-xl font-semibold text-fg">
            Paper outline ({brief.sections.length} sections)
          </summary>
          <ol className="px-4 pb-4 space-y-1">
            {brief.sections.map((section) => (
              <li key={section.id} className={section.level > 1 ? 'pl-6' : ''}>
                <ExternalLink href={section.url}>{sectionLabel(section)}</ExternalLink>
              </li>
            ))}
          </ol>
        </details>
      )}

      {readAlong?.placement === 'chat' && <ReadAlongPanel readAlong={readAlong} fontSize={fontSize} />}

      <PaperChat brief={brief} listeningTo={listeningTo} preparing={preparing} onListen={onListenAnswer} />

      <footer className="text-sm text-subtle space-y-1 border-t border-line pt-4">
        <p>AI-generated brief. Check anything you rely on against the paper.</p>
        {brief.readFrom === 'pdf' && (
          <p>arXiv has no HTML version of this paper, so it was read from the PDF and section links are unavailable.</p>
        )}
        {brief.droppedCitations > 0 && (
          <p>
            {brief.droppedCitations} section {brief.droppedCitations === 1 ? 'reference' : 'references'} the AI made up
            {' '}{brief.droppedCitations === 1 ? 'was' : 'were'} removed.
          </p>
        )}
      </footer>
    </article>
  );
}

function ReadAlongPanel({ readAlong, fontSize }: { readAlong: ReadAlong; fontSize: number }): React.JSX.Element {
  return (
    <section aria-label="Now reading" className="rounded-xl border border-blue-500/40 bg-raised/40 p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h3 className="text-sm font-bold uppercase tracking-wider text-blue-300">Now reading: {readAlong.label}</h3>
        {readAlong.tapToSeek && <p className="text-sm text-subtle">Tap any word to play from there.</p>}
      </div>
      <HighlightedText
        ref={readAlong.textRef}
        text={readAlong.text}
        progress={readAlong.progress}
        highlight={readAlong.highlight}
        fontSize={Math.max(15, Math.round(fontSize * 0.9))}
        tapToSeek={readAlong.tapToSeek}
        onSeekToCharacter={readAlong.onSeekToCharacter}
      />
    </section>
  );
}

function Layer({
  title,
  layer,
  loadedLayer,
  preparing,
  onListen,
  children,
}: {
  title: string;
  layer: BriefLayer;
  loadedLayer: BriefLayer | null;
  preparing: boolean;
  onListen: (layer: BriefLayer) => void;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <section aria-label={title}>
      <div className="flex items-center justify-between gap-3 mb-3">
        <h3 className="text-2xl font-bold text-fg">{title}</h3>
        <ListenButton layer={layer} loadedLayer={loadedLayer} preparing={preparing} onListen={onListen}>
          Listen
        </ListenButton>
      </div>
      {children}
    </section>
  );
}

function ListenButton({
  layer,
  loadedLayer,
  preparing,
  onListen,
  primary = false,
  children,
}: {
  layer: BriefLayer;
  loadedLayer: BriefLayer | null;
  preparing: boolean;
  onListen: (layer: BriefLayer) => void;
  primary?: boolean;
  children: ReactNode;
}): React.JSX.Element {
  const current = loadedLayer === layer;
  const busy = current && preparing;
  return (
    <button
      type="button"
      onClick={() => onListen(layer)}
      aria-pressed={current}
      aria-busy={busy}
      title={busy ? 'Generating audio…' : current ? 'Playing in the player below' : 'Read this aloud'}
      className={`flex items-center gap-2 px-3 py-2 rounded-md text-sm font-semibold border transition-colors shrink-0 ${
        primary || current
          ? 'bg-blue-600 hover:bg-blue-700 border-blue-500 text-white'
          : 'bg-raised hover:bg-raised-hover border-line-strong text-fg'
      }`}
    >
      <span className="w-4 h-4 inline-flex [&>svg]:w-4 [&>svg]:h-4">
        {busy ? <LoaderIcon /> : <PlayIcon />}
      </span>
      <span>{busy ? 'Generating audio…' : children}</span>
    </button>
  );
}

function Citations({ brief, point }: { brief: PaperBrief; point: BriefPoint }): React.JSX.Element | null {
  const sections = point.sectionIds
    .map((id) => sectionById(brief, id))
    .filter((section): section is NonNullable<typeof section> => !!section);
  if (sections.length === 0) return null;

  return (
    <span className="whitespace-nowrap">
      {sections.map((section) => (
        <CitationLink key={section.id} href={section.url} title={sectionLabel(section)}>
          {citationText(section)}
        </CitationLink>
      ))}
    </span>
  );
}

/** `§3.2`, `Appendix B`, or the title when the heading has no number. */
export function citationText(section: PaperSection): string {
  return section.number ? (/^appendix/i.test(section.number) ? section.number : `§${section.number}`) : section.title;
}

export function CitationLink({ href, title, children }: { href: string; title?: string; children: ReactNode }): React.JSX.Element {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
      className="inline-block ml-1 px-1.5 py-0.5 text-xs font-semibold rounded bg-blue-500/15 text-blue-400 hover:bg-blue-500/25 hover:text-blue-300 align-middle"
    >
      {children}
    </a>
  );
}

function ExternalLink({ href, className = '', children }: { href: string; className?: string; children: ReactNode }): React.JSX.Element {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`text-blue-400 hover:text-blue-300 hover:underline transition ${className}`}
    >
      {children}
    </a>
  );
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
