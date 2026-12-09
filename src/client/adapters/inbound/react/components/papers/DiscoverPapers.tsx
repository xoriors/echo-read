import React, { useEffect, useState } from 'react';

import { messageOf } from '../../../../../../shared/domain/errors';
import {
  PAPER_FEED_LABEL,
  SUGGESTED_CATEGORIES,
  type DiscoveredPaper,
  type DiscoveryResult,
  type ReadingListItem,
} from '../../../../../../shared/domain/paperDiscovery';
import {
  parsePaperPreferences,
  parseStoredDiscovery,
  timeAgo,
  toggleCategory,
  type PaperPreferences,
} from '../../../../../domain/paperPreferences';
import { useContainer } from '../../ContainerContext';
import { PrimaryButton, TEXT_INPUT_CLASS } from '../controls';
import { LoaderIcon } from '../icons';

const PREFERENCES_KEY = 'echoread.papers.preferences';
const LAST_RUN_KEY = 'echoread.papers.lastDiscovery';

interface DiscoverPapersProps {
  /** Papers already on the reading list, which cannot be picked again. */
  listed: ReadonlySet<string>;
  onAdded: (items: ReadingListItem[]) => void;
  onShowList: () => void;
}

/**
 * Finds recent papers and ranks them against the reader's interests.
 *
 * Runs only when asked: a run reads two feeds and makes a model call, which is
 * not something to do on every visit. The last result is kept, so coming back
 * to the tab shows it with its age.
 */
export function DiscoverPapers({ listed, onAdded, onShowList }: DiscoverPapersProps): React.JSX.Element {
  const { papers } = useContainer();
  const [preferences, setPreferences] = useState<PaperPreferences>(() => parsePaperPreferences(read(PREFERENCES_KEY)));
  const [result, setResult] = useState<DiscoveryResult | null>(() => parseStoredDiscovery(read(LAST_RUN_KEY)));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [running, setRunning] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => write(PREFERENCES_KEY, JSON.stringify(preferences)), [preferences]);

  const run = async (): Promise<void> => {
    setRunning(true);
    setError(null);
    try {
      const found = await papers.discover(preferences);
      setResult(found);
      setSelected(new Set());
      write(LAST_RUN_KEY, JSON.stringify(found));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setRunning(false);
    }
  };

  const add = async (): Promise<void> => {
    if (!result || selected.size === 0) return;
    setAdding(true);
    setError(null);
    try {
      const chosen = result.papers.filter((paper) => selected.has(paper.arxivId));
      onAdded(await papers.add(chosen.map(({ arxivId, title }) => ({ arxivId, title }))));
      setSelected(new Set());
      onShowList();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setAdding(false);
    }
  };

  const toggle = (arxivId: string): void =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(arxivId)) next.delete(arxivId);
      else next.add(arxivId);
      return next;
    });

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <label className="block">
          <span className="text-lg font-semibold text-secondary">What are you interested in?</span>
          <input
            type="text"
            value={preferences.interests}
            onChange={(event) => setPreferences({ ...preferences, interests: event.target.value })}
            className={`mt-2 w-full ${TEXT_INPUT_CLASS}`}
            aria-label="Your interests"
            disabled={running}
          />
        </label>
        <div>
          <span className="text-sm text-muted">arXiv categories to scan (Hugging Face trending is always included)</span>
          <div className="flex flex-wrap gap-2 mt-2">
            {SUGGESTED_CATEGORIES.map((category) => {
              const on = preferences.categories.includes(category.id);
              return (
                <button
                  key={category.id}
                  type="button"
                  aria-pressed={on}
                  title={category.label}
                  disabled={running}
                  onClick={() => setPreferences(toggleCategory(preferences, category.id))}
                  className={`px-3 py-1 rounded-full text-sm font-semibold border transition-colors disabled:opacity-50 ${
                    on ? 'bg-blue-600 border-blue-500 text-white' : 'bg-raised border-line-strong text-chrome hover:bg-raised-hover'
                  }`}
                >
                  {category.id}
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <PrimaryButton onClick={() => void run()} disabled={running} className="w-full sm:w-auto whitespace-nowrap">
            {running ? (
              <>
                <LoaderIcon />
                <span className="ml-2">Searching and ranking...</span>
              </>
            ) : (
              'Find papers'
            )}
          </PrimaryButton>
          {result && !running && (
            <span className="text-sm text-subtle">
              Last run {timeAgo(result.generatedAt)}: {result.papers.length} papers
              {result.ranked ? ', ranked for you' : ', by popularity (ranking was unavailable)'}
              {result.unavailableFeeds.length > 0 &&
                `. ${result.unavailableFeeds.map((feed) => PAPER_FEED_LABEL[feed]).join(' and ')} could not be reached`}
            </span>
          )}
        </div>
      </div>

      {error && <p className="text-red-400 font-semibold" role="alert">{error}</p>}

      {result && result.papers.length > 0 && (
        <ol className="space-y-3" aria-label="Discovered papers">
          {result.papers.map((paper) => (
            <PaperRow
              key={paper.arxivId}
              paper={paper}
              listed={listed.has(paper.arxivId)}
              selected={selected.has(paper.arxivId)}
              onToggle={() => toggle(paper.arxivId)}
            />
          ))}
        </ol>
      )}

      {selected.size > 0 && (
        <div className="sticky bottom-4 z-10 flex justify-center">
          <PrimaryButton onClick={() => void add()} disabled={adding} className="shadow-2xl">
            {adding ? <LoaderIcon /> : `Add ${selected.size} to reading list and brief ${selected.size === 1 ? 'it' : 'them'}`}
          </PrimaryButton>
        </div>
      )}
    </div>
  );
}

function PaperRow({
  paper,
  listed,
  selected,
  onToggle,
}: {
  paper: DiscoveredPaper;
  listed: boolean;
  selected: boolean;
  onToggle: () => void;
}): React.JSX.Element {
  const authors = paper.authors.length > 3 ? `${paper.authors[0]} et al.` : paper.authors.join(', ');

  return (
    <li
      className={`rounded-lg border p-4 transition-colors ${
        selected ? 'border-blue-500 bg-blue-500/10' : 'border-line bg-raised/40'
      }`}
    >
      <div className="flex gap-3">
        <input
          type="checkbox"
          checked={selected || listed}
          disabled={listed}
          onChange={onToggle}
          aria-label={`Choose ${paper.title}`}
          className="mt-1.5 w-5 h-5 shrink-0 accent-blue-500 cursor-pointer disabled:cursor-default"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-start gap-3">
            {paper.score !== null && <ScoreBadge score={paper.score} />}
            <a
              href={`https://arxiv.org/abs/${paper.arxivId}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-lg font-semibold text-fg hover:text-blue-400 hover:underline break-words"
            >
              {paper.title}
            </a>
          </div>
          {paper.why && <p className="text-secondary">{paper.why}</p>}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            {authors && <span>{authors}</span>}
            {paper.publishedAt && <span>{paper.publishedAt.slice(0, 10)}</span>}
            {paper.feeds.includes('huggingface') && (
              <a
                href={`https://huggingface.co/papers/${paper.arxivId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-fg"
                title="Listed on Hugging Face daily papers"
              >
                Hugging Face{paper.upvotes !== null ? ` ▲${paper.upvotes}` : ''}
              </a>
            )}
            {paper.feeds.includes('arxiv') && <span title="New on arXiv">arXiv {paper.categories[0] ?? ''}</span>}
            {paper.codeUrl && (
              <a href={paper.codeUrl} target="_blank" rel="noopener noreferrer" className="hover:text-fg">
                Code
              </a>
            )}
            {listed && <span className="text-green-400 font-semibold">On your list</span>}
          </div>
          {paper.abstract && (
            <details className="text-sm">
              <summary className="cursor-pointer text-subtle hover:text-fg select-none">Abstract</summary>
              <p className="mt-1 text-chrome leading-relaxed">{paper.abstract}</p>
            </details>
          )}
        </div>
      </div>
    </li>
  );
}

function ScoreBadge({ score }: { score: number }): React.JSX.Element {
  const tone = score >= 8 ? 'bg-green-600' : score >= 5 ? 'bg-blue-600' : 'bg-gray-600';
  return (
    <span
      className={`shrink-0 mt-0.5 inline-flex items-center justify-center w-9 h-7 rounded-md text-sm font-bold text-white ${tone}`}
      title={`Relevance to your interests: ${score} out of 10`}
    >
      {score}
    </span>
  );
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Out of quota or storage disabled: discovery still works, it just forgets.
  }
}
