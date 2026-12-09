import React, { useEffect, useState } from 'react';

import { messageOf } from '../../../../../../shared/domain/errors';
import type { PaperBrief } from '../../../../../../shared/domain/paperBrief';
import { hasPendingWork, type ReadingListItem, type ReadingStatus } from '../../../../../../shared/domain/paperDiscovery';
import { timeAgo } from '../../../../../domain/paperPreferences';
import {
  enableReminders,
  reminderState,
  type ReminderState,
} from '../../../../outbound/browser/pushSubscriptions';
import { useContainer } from '../../ContainerContext';
import { LoaderIcon } from '../icons';

/** How often the list is re-read while briefs are being written. */
export const READING_LIST_POLL_MS = 4_000;

interface ReadingListProps {
  items: ReadingListItem[];
  onItems: (items: ReadingListItem[]) => void;
  onOpenPaper?: (brief: PaperBrief) => void;
}

const STATUS_LABEL: Record<ReadingStatus, string> = {
  queued: 'Queued',
  preparing: 'Writing brief…',
  ready: 'Ready',
  failed: 'Failed',
};

const STATUS_TONE: Record<ReadingStatus, string> = {
  queued: 'bg-raised text-chrome border-line-strong',
  preparing: 'bg-blue-500/15 text-blue-400 border-blue-500/40',
  ready: 'bg-green-600/15 text-green-400 border-green-600/40',
  failed: 'bg-red-900/30 text-red-400 border-red-500/40',
};

/**
 * Papers chosen for later, briefed on the server.
 *
 * The briefs are written whether or not this view is open; it only polls while
 * something is still pending, so an idle list costs nothing.
 */
export function ReadingList({ items, onItems, onOpenPaper }: ReadingListProps): React.JSX.Element {
  const { papers } = useContainer();
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notify, setNotify] = useState<ReminderState | null>(null);

  const pending = hasPendingWork(items);

  useEffect(() => {
    void papers.readingList().then(onItems, () => {});
  }, [papers, onItems]);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(() => {
      void papers.readingList().then(onItems, () => {});
    }, READING_LIST_POLL_MS);
    return () => window.clearInterval(timer);
  }, [pending, papers, onItems]);

  useEffect(() => {
    void reminderState().then(setNotify, () => setNotify('unsupported'));
  }, []);

  const act = async (work: () => Promise<ReadingListItem[]>): Promise<void> => {
    setError(null);
    try {
      onItems(await work());
    } catch (caught) {
      setError(messageOf(caught));
    }
  };

  const open = async (item: ReadingListItem): Promise<void> => {
    setOpening(item.arxivId);
    setError(null);
    try {
      const brief = await papers.brief(item.arxivId);
      onOpenPaper?.(brief);
      onItems(items.map((existing) => (existing.arxivId === item.arxivId ? { ...existing, seenAt: new Date().toISOString() } : existing)));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setOpening(null);
    }
  };

  if (items.length === 0) {
    return (
      <p className="text-chrome text-lg text-center py-6">
        Nothing here yet. Pick papers in Discover and their briefs are written here in the background.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {pending && (
        <p className="text-sm text-muted flex items-center gap-2">
          <span className="inline-flex w-4 h-4 [&>svg]:w-4 [&>svg]:h-4">
            <LoaderIcon />
          </span>
          Briefs are being written on the server. You can close this tab; they will be here when you come back.
        </p>
      )}

      {notify === 'off' && (
        <button
          type="button"
          onClick={() => void enableReminders().then(setNotify)}
          className="text-sm font-semibold text-blue-400 hover:text-blue-300 hover:underline"
        >
          Notify me when briefs are ready (also turns on review reminders)
        </button>
      )}
      {notify === 'on' && <p className="text-sm text-subtle">Notifications are on: you will be told when briefs are ready.</p>}

      {error && <p className="text-red-400 font-semibold" role="alert">{error}</p>}

      <ul className="space-y-2" aria-label="Reading list">
        {items.map((item) => (
          <li key={item.arxivId} className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-lg border border-line bg-raised/40 p-4">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`text-xs font-bold px-2 py-0.5 rounded border ${STATUS_TONE[item.status]}`}>{STATUS_LABEL[item.status]}</span>
                {item.status === 'ready' && !item.seenAt && <span className="text-xs font-bold text-green-400">New</span>}
                <span className="text-xs text-subtle">
                  {item.arxivId} · added {timeAgo(item.addedAt)}
                </span>
              </div>
              <p className="mt-1 text-lg font-semibold text-fg break-words">{item.title}</p>
              {item.status === 'failed' && item.error && <p className="text-sm text-red-400">{item.error}</p>}
            </div>
            <div className="flex gap-2 shrink-0">
              {item.status === 'ready' && (
                <button
                  type="button"
                  onClick={() => void open(item)}
                  disabled={opening !== null}
                  className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50"
                >
                  {opening === item.arxivId ? 'Opening…' : 'Open brief'}
                </button>
              )}
              {item.status === 'failed' && (
                <button
                  type="button"
                  onClick={() => void act(() => papers.add([{ arxivId: item.arxivId, title: item.title }]))}
                  className="px-4 py-2 rounded-md bg-raised hover:bg-raised-hover border border-line-strong text-fg font-semibold"
                >
                  Retry
                </button>
              )}
              <button
                type="button"
                onClick={() => void act(() => papers.remove(item.arxivId))}
                aria-label={`Remove ${item.title}`}
                className="px-3 py-2 rounded-md bg-raised hover:bg-raised-hover border border-line-strong text-chrome font-semibold"
              >
                Remove
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
