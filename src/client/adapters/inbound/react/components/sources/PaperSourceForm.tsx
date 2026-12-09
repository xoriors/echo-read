import React, { useCallback, useEffect, useState } from 'react';

import type { ReadingListItem } from '../../../../../../shared/domain/paperDiscovery';
import { useContainer } from '../../ContainerContext';
import { PrimaryButton, SegmentedButton, TEXT_INPUT_CLASS } from '../controls';
import { LoaderIcon } from '../icons';
import { DiscoverPapers } from '../papers/DiscoverPapers';
import { ReadingList } from '../papers/ReadingList';
import type { SourceFormProps } from './SourceFormProps';

export type PapersView = 'open' | 'discover' | 'list';

/** `?papers=reading-list`, which a "briefs ready" notification opens. */
export function papersViewFromLocation(search: string): PapersView | null {
  const value = new URLSearchParams(search).get('papers');
  if (value === 'reading-list') return 'list';
  if (value === 'discover') return 'discover';
  return null;
}

/**
 * The Papers tab: open one paper now, find new ones, or come back to the ones
 * being briefed in the background.
 *
 * One tab rather than one per site, because nearly every paper site keys its
 * pages by arXiv id — separate tabs would list the same papers twice.
 */
export function PaperSourceForm(props: SourceFormProps): React.JSX.Element {
  const { papers } = useContainer();
  const [view, setView] = useState<PapersView>(() => papersViewFromLocation(window.location.search) ?? 'open');
  const [items, setItems] = useState<ReadingListItem[]>([]);

  const refresh = useCallback(async () => {
    try {
      setItems(await papers.readingList());
    } catch {
      // The list is a convenience here; its own view reports failures.
    }
  }, [papers]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const readyCount = items.filter((item) => item.status === 'ready' && !item.seenAt).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-center gap-2 p-1 bg-raised rounded-lg" role="group" aria-label="Papers">
        <SegmentedButton selected={view === 'open'} onClick={() => setView('open')} className="min-w-28">
          Open a paper
        </SegmentedButton>
        <SegmentedButton selected={view === 'discover'} onClick={() => setView('discover')} className="min-w-28">
          Discover
        </SegmentedButton>
        <SegmentedButton selected={view === 'list'} onClick={() => setView('list')} className="min-w-28">
          Reading list
          {readyCount > 0 && (
            <span className="ml-2 inline-flex items-center justify-center min-w-5 h-5 px-1.5 text-xs rounded-full bg-green-600 text-white">
              {readyCount}
            </span>
          )}
        </SegmentedButton>
      </div>

      {view === 'open' && <OpenPaper {...props} />}
      {view === 'discover' && (
        <DiscoverPapers
          listed={new Set(items.map((item) => item.arxivId))}
          onAdded={(updated) => {
            setItems(updated);
          }}
          onShowList={() => setView('list')}
        />
      )}
      {view === 'list' && <ReadingList items={items} onItems={setItems} onOpenPaper={props.onOpenPaper} />}
    </div>
  );
}

function OpenPaper({ controller, busy, canSubmit, onSubmit }: SourceFormProps): React.JSX.Element {
  return (
    <div className="space-y-4">
      <p className="text-chrome text-lg">
        Paste an arXiv paper to get a TL;DR, a summary, notes section by section and the takeaways, each linked back to
        the paper, ready to read or listen to.
      </p>
      <div className="flex flex-col sm:flex-row items-center space-y-4 sm:space-y-0 sm:space-x-4">
        <input
          type="url"
          inputMode="url"
          value={controller.form.url}
          onChange={(event) => controller.setUrl(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && onSubmit()}
          placeholder="https://arxiv.org/abs/2512.24601"
          aria-label="Paper link or arXiv id"
          className={`flex-grow w-full ${TEXT_INPUT_CLASS}`}
          disabled={busy}
        />
        <PrimaryButton onClick={onSubmit} disabled={busy || !canSubmit} className="w-full sm:w-auto whitespace-nowrap">
          {busy ? (
            <>
              <LoaderIcon />
              <span className="ml-2">Reading...</span>
            </>
          ) : (
            'Brief Me'
          )}
        </PrimaryButton>
      </div>
      <p className="text-sm text-subtle">
        Works with links from arxiv.org, alphaxiv.org and huggingface.co/papers, or a bare id such as 2512.24601.
      </p>
    </div>
  );
}
