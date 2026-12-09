import type { PaperBrief } from '../../shared/domain/paperBrief';
import { versionedId } from '../../shared/domain/arxiv';
import { isPaperChatAction, type PaperChatTurn, type PaperDiagram } from '../../shared/domain/paperChat';

/**
 * Conversations with papers, kept per paper version.
 *
 * Separate from the library: history keeps five documents, but a conversation
 * about a paper is worth returning to long after it has scrolled out of it.
 */
export interface PaperChats {
  /** Keyed by {@link chatKey}. */
  byPaper: Record<string, { turns: PaperChatTurn[]; updatedAt: string }>;
}

export const EMPTY_PAPER_CHATS: PaperChats = { byPaper: {} };

/** Conversations kept, most recently used first. */
export const PAPER_CHATS_LIMIT = 40;

/** Turns kept per paper: plenty for a session, and bounded for storage. */
export const TURNS_PER_PAPER_LIMIT = 60;

/** The paper as the brief read it: id and version, e.g. `2512.24601v3`. */
export function chatKey(brief: PaperBrief): string {
  return versionedId({ id: brief.paper.arxivId, version: brief.paper.version });
}

export function chatFor(chats: PaperChats, key: string): PaperChatTurn[] {
  return chats.byPaper[key]?.turns ?? [];
}

/** Replaces one paper's conversation, keeping only the most recent ones overall. */
export function withChat(chats: PaperChats, key: string, turns: PaperChatTurn[], now: string): PaperChats {
  const byPaper = { ...chats.byPaper };
  if (turns.length === 0) delete byPaper[key];
  else byPaper[key] = { turns: turns.slice(-TURNS_PER_PAPER_LIMIT), updatedAt: now };

  const kept = Object.entries(byPaper)
    .sort(([, a], [, b]) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, PAPER_CHATS_LIMIT);
  return { byPaper: Object.fromEntries(kept) };
}

/** Reads stored conversations defensively: anything malformed is dropped, not thrown. */
export function parsePaperChats(raw: unknown): PaperChats {
  const byPaper = (raw as { byPaper?: unknown } | null)?.byPaper;
  if (!byPaper || typeof byPaper !== 'object') return EMPTY_PAPER_CHATS;

  const entries = Object.entries(byPaper as Record<string, unknown>).flatMap(([key, value]) => {
    const record = value as { turns?: unknown; updatedAt?: unknown } | null;
    if (!Array.isArray(record?.turns) || typeof record.updatedAt !== 'string') return [];
    const turns = record.turns.flatMap((turn): PaperChatTurn[] => {
      const clean = turnOf(turn);
      return clean ? [clean] : [];
    });
    return turns.length > 0 ? [[key, { turns, updatedAt: record.updatedAt }] as const] : [];
  });
  return { byPaper: Object.fromEntries(entries) };
}

/**
 * One stored turn, with every optional field the page dereferences checked:
 * an action this version does not know, follow-ups that are not a list or a
 * diagram without source would otherwise throw while rendering the chat.
 */
function turnOf(raw: unknown): PaperChatTurn | null {
  const turn = raw as Partial<Record<keyof PaperChatTurn, unknown>> | null;
  if (!turn || typeof turn !== 'object') return null;
  if ((turn.role !== 'user' && turn.role !== 'assistant') || typeof turn.text !== 'string') return null;

  const diagram = turn.diagram as Partial<PaperDiagram> | null | undefined;
  const followUps = Array.isArray(turn.followUps) ? turn.followUps.filter((item): item is string => typeof item === 'string') : [];
  return {
    role: turn.role,
    text: turn.text,
    ...(isPaperChatAction(turn.action) ? { action: turn.action } : {}),
    ...(diagram && typeof diagram.title === 'string' && typeof diagram.mermaid === 'string'
      ? { diagram: { title: diagram.title, mermaid: diagram.mermaid } }
      : {}),
    ...(turn.deep === true ? { deep: true } : {}),
    ...(followUps.length > 0 ? { followUps } : {}),
    at: typeof turn.at === 'string' ? turn.at : '',
  };
}
