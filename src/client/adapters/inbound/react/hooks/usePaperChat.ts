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

/**
 * One paper's conversation: loaded from storage when the paper opens, saved
 * after every turn, and sent back with each question so follow-ups make sense.
 */
export function usePaperChat(brief: PaperBrief): PaperChatState {
  const { papers, paperChats } = useContainer();
  const key = chatKey(brief);
  const [turns, setTurns] = useState<PaperChatTurn[]>(() => chatFor(paperChats.read(), key));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The paper the latest request was for, so an answer that lands after the
  // reader moved to another paper is not written into the wrong conversation.
  const current = useRef(key);

  useEffect(() => {
    // The first paper was read by the initial state; only a change reads again.
    if (current.current === key) return;
    current.current = key;
    setTurns(chatFor(paperChats.read(), key));
    setPending(false);
    setError(null);
  }, [key, paperChats]);

  const save = useCallback(
    (forKey: string, next: PaperChatTurn[]) => {
      paperChats.write(withChat(paperChats.read(), forKey, next, new Date().toISOString()));
      if (current.current === forKey) setTurns(next);
    },
    [paperChats],
  );

  const ask = useCallback(
    async (question: string, action?: PaperChatAction, deep = false) => {
      const text = questionFor(question, action);
      if (!text || pending) return;

      const forKey = key;
      const asked: PaperChatTurn = {
        role: 'user',
        text,
        ...(action ? { action } : {}),
        ...(deep ? { deep } : {}),
        at: new Date().toISOString(),
      };
      const history = turns.slice(-MAX_CHAT_HISTORY_TURNS).map(({ role, text: said }) => ({ role, text: said }));
      const withQuestion = [...turns, asked];
      save(forKey, withQuestion);
      setPending(true);
      setError(null);

      try {
        const answer = await papers.ask({ paper: forKey, question: text, action, history, deep });
        // Added to the conversation as it stands now, not as it stood when the
        // question went out: it may have been cleared, or grown in the
        // meantime after the reader left this paper and came back.
        const latest = chatFor(paperChats.read(), forKey);
        const stillAsked = latest.some((turn) => turn.role === 'user' && turn.at === asked.at && turn.text === asked.text);
        if (stillAsked) save(forKey, [...latest, answer]);
      } catch (failure) {
        if (current.current === forKey) setError(messageOf(failure, 'The question could not be answered.'));
      } finally {
        if (current.current === forKey) setPending(false);
      }
    },
    [key, paperChats, papers, pending, save, turns],
  );

  const clear = useCallback(() => save(key, []), [key, save]);

  return { turns, pending, error, ask, clear };
}
