import { useCallback, useEffect, useRef, useState } from 'react';

import type { PaperBrief } from '../../../../../shared/domain/paperBrief';
import { messageOf } from '../../../../../shared/domain/errors';
import { MAX_CHAT_HISTORY_TURNS, questionFor, type PaperChatAction, type PaperChatTurn } from '../../../../../shared/domain/paperChat';
import { chatFor, chatKey, withChat } from '../../../../domain/paperChats';
import { useContainer } from '../ContainerContext';

export interface PaperChatState {
  turns: PaperChatTurn[];
  pending: boolean;
  error: string | null;
  ask: (question: string, action?: PaperChatAction, deep?: boolean) => Promise<void>;
  clear: () => void;
}

/** Questions still out, by paper: a reader who leaves a paper and comes back sees it still waiting. */
const inFlight = new Map<string, Promise<unknown>>();

/**
 * One paper's conversation: loaded from storage when the paper opens, saved
 * after every turn, and sent back with each question so follow-ups make sense.
 * The component that uses this is keyed by paper, so each paper starts fresh.
 */
export function usePaperChat(brief: PaperBrief): PaperChatState {
  const { papers, paperChats } = useContainer();
  const key = chatKey(brief);
  const [turns, setTurns] = useState<PaperChatTurn[]>(() => chatFor(paperChats.read(), key));
  const [pending, setPending] = useState(() => inFlight.has(key));
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    // A question asked before the reader left and came back: wait for it here too.
    const settle = (): void => {
      if (!mounted.current) return;
      setTurns(chatFor(paperChats.read(), key));
      setPending(false);
    };
    const waiting = inFlight.get(key);
    // Its failure is the asking view's to report; here it only ends the wait.
    if (waiting) waiting.then(settle, settle);
    // It may have settled between the first render and now: catch up at once.
    else settle();
    return () => {
      mounted.current = false;
    };
  }, [key, paperChats]);

  const save = useCallback(
    (next: PaperChatTurn[]) => {
      paperChats.write(withChat(paperChats.read(), key, next, new Date().toISOString()));
      if (mounted.current) setTurns(next);
    },
    [key, paperChats],
  );

  const ask = useCallback(
    async (question: string, action?: PaperChatAction, deep = false) => {
      const text = questionFor(question, action);
      if (!text || pending || inFlight.has(key)) return;

      const asked: PaperChatTurn = {
        role: 'user',
        text,
        ...(action ? { action } : {}),
        ...(deep ? { deep } : {}),
        at: new Date().toISOString(),
      };
      // Built on what is stored now, not on this tab's copy: another tab may
      // have added to the conversation since it was loaded here.
      const before = chatFor(paperChats.read(), key);
      const history = before.slice(-MAX_CHAT_HISTORY_TURNS).map(({ role, text: said }) => ({ role, text: said }));
      save([...before, asked]);
      setPending(true);
      setError(null);

      const request = papers.ask({ paper: key, question: text, action, history, deep });
      inFlight.set(key, request);
      try {
        const answer = await request;
        // Added to the conversation as it stands now, not as it stood when the
        // question went out: it may have been cleared, or grown, meanwhile.
        const latest = chatFor(paperChats.read(), key);
        const stillAsked = latest.some((turn) => turn.role === 'user' && turn.at === asked.at && turn.text === asked.text);
        if (stillAsked) save([...latest, answer]);
      } catch (failure) {
        if (mounted.current) setError(messageOf(failure, 'The question could not be answered.'));
      } finally {
        if (inFlight.get(key) === request) inFlight.delete(key);
        if (mounted.current) setPending(false);
      }
    },
    [key, paperChats, papers, pending, save],
  );

  const clear = useCallback(() => save([]), [save]);

  return { turns, pending, error, ask, clear };
}
