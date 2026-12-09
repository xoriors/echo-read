import React, { Component, Suspense, lazy, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { sectionById, sectionLabel, type PaperBrief } from '../../../../../../shared/domain/paperBrief';
import {
  MAX_QUESTION_CHARACTERS,
  PAPER_CHAT_ACTIONS,
  PAPER_CHAT_ACTION_INFO,
  splitCitations,
  type PaperChatTurn,
  type PaperDiagram,
} from '../../../../../../shared/domain/paperChat';
import { usePaperChat } from '../../hooks/usePaperChat';
import { LoaderIcon, PlayIcon } from '../icons';
import { CitationLink, citationText } from '../PaperPanel';

// Excalidraw is over a megabyte; it is fetched the first time a diagram is shown.
// One retry covers a dropped connection; a chunk that is gone for good (an
// old tab after a deploy) falls to the boundary below and shows the source.
const DiagramView = lazy(() => import('./DiagramView').catch(() => import('./DiagramView')));

/** Shows a diagram's source when the drawing code cannot load, instead of taking the page down. */
class DiagramBoundary extends Component<{ diagram: PaperDiagram; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <figure aria-label={`Diagram: ${this.props.diagram.title}`} className="space-y-2">
        <figcaption className="text-sm font-semibold text-fg">{this.props.diagram.title}</figcaption>
        <p className="text-sm text-muted">The diagram view could not load; reload the page to try again. Its source:</p>
        <pre className="overflow-x-auto rounded-lg bg-black/40 border border-line p-3 text-sm">
          <code>{this.props.diagram.mermaid}</code>
        </pre>
      </figure>
    );
  }
}

interface PaperChatProps {
  brief: PaperBrief;
  /** The answer the player holds, so its Listen button reads as current. */
  listeningTo: string | null;
  preparing: boolean;
  onListen: (turn: PaperChatTurn) => void;
}

/**
 * Questions and answers about the open paper.
 *
 * One-tap actions cover what most readers ask first; every answer cites the
 * paper inline, can be heard, may carry a diagram, and offers follow-ups.
 */
export function PaperChat({ brief, listeningTo, preparing, onListen }: PaperChatProps): React.JSX.Element {
  const { turns, pending, error, ask, clear } = usePaperChat(brief);
  const [draft, setDraft] = useState('');
  const [deep, setDeep] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const lastAnswer = [...turns].reverse().find((turn) => turn.role === 'assistant');

  useEffect(() => {
    if (pending || turns.length > 0) endRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [pending, turns.length]);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!draft.trim()) return;
    void ask(draft, undefined, deep);
    setDraft('');
  };

  return (
    <section aria-label="Ask about this paper" className="border-t border-line pt-6">
      <div className="flex items-center justify-between gap-3 mb-3">
        <h3 className="text-2xl font-bold text-fg">Ask about this paper</h3>
        {turns.length > 0 && (
          <button type="button" onClick={clear} className="text-sm text-muted hover:text-fg underline-offset-2 hover:underline">
            Clear conversation
          </button>
        )}
      </div>

      {turns.length > 0 && (
        <ol className="space-y-4 mb-4" aria-label="Conversation">
          {turns.map((turn, index) => (
            <li key={`${turn.at}-${index}`}>
              {turn.role === 'user' ? (
                <Question turn={turn} />
              ) : (
                <Answer
                  brief={brief}
                  turn={turn}
                  current={listeningTo === turn.at}
                  preparing={preparing && listeningTo === turn.at}
                  onListen={() => onListen(turn)}
                />
              )}
            </li>
          ))}
        </ol>
      )}

      {pending && (
        <p className="flex items-center gap-2 text-muted mb-4" role="status">
          <span className="w-4 h-4 inline-flex [&>svg]:w-4 [&>svg]:h-4">
            <LoaderIcon />
          </span>
          {deep ? 'Thinking harder about the paper…' : 'Reading the paper…'}
        </p>
      )}
      {error && (
        <p className="text-red-400 mb-4" role="alert">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-2 mb-3" aria-label="Suggested questions">
        {(lastAnswer?.followUps?.length ? [] : PAPER_CHAT_ACTIONS).map((action) => (
          <Chip key={action} disabled={pending} onClick={() => void ask('', action, deep)}>
            {PAPER_CHAT_ACTION_INFO[action].label}
          </Chip>
        ))}
        {lastAnswer?.followUps?.map((question) => (
          <Chip key={question} disabled={pending} onClick={() => void ask(question, undefined, deep)}>
            {question}
          </Chip>
        ))}
        {lastAnswer?.followUps?.length ? (
          <Chip disabled={pending} onClick={() => void ask('', 'diagram', deep)}>
            {PAPER_CHAT_ACTION_INFO.diagram.label}
          </Chip>
        ) : null}
      </div>

      <form onSubmit={submit} className="flex gap-2">
        <label htmlFor="paper-question" className="sr-only">
          Your question
        </label>
        <textarea
          id="paper-question"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) submit(event);
          }}
          maxLength={MAX_QUESTION_CHARACTERS}
          rows={2}
          placeholder="Ask anything about this paper, or ask for a diagram…"
          className="flex-1 min-w-0 resize-y rounded-lg bg-raised border border-line-strong px-3 py-2 text-fg placeholder:text-subtle focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <button
          type="submit"
          disabled={pending || !draft.trim()}
          className="self-end px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
        >
          Ask
        </button>
      </form>
      <label className="mt-2 inline-flex items-center gap-2 text-sm text-muted cursor-pointer select-none">
        <input
          type="checkbox"
          checked={deep}
          onChange={(event) => setDeep(event.target.checked)}
          className="w-4 h-4 accent-blue-500"
        />
        Think harder <span className="text-subtle">(slower, more careful)</span>
      </label>
      <div ref={endRef} />
    </section>
  );
}

function Question({ turn }: { turn: PaperChatTurn }): React.JSX.Element {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-blue-600/20 border border-blue-500/30 px-4 py-2 text-fg whitespace-pre-wrap">
        {turn.action ? PAPER_CHAT_ACTION_INFO[turn.action].label : turn.text}
      </p>
    </div>
  );
}

function Answer({
  brief,
  turn,
  current,
  preparing,
  onListen,
}: {
  brief: PaperBrief;
  turn: PaperChatTurn;
  current: boolean;
  preparing: boolean;
  onListen: () => void;
}): React.JSX.Element {
  return (
    <article className="rounded-2xl rounded-bl-sm bg-raised/60 border border-line px-4 py-3 space-y-3" aria-label="Answer">
      {turn.deep && <p className="text-xs font-semibold uppercase tracking-wider text-blue-300">Thought harder</p>}
      <AnswerText brief={brief} text={turn.text} />
      {turn.diagram && (
        <DiagramBoundary diagram={turn.diagram}>
          <Suspense
            fallback={
              <p className="text-muted text-sm" role="status">
                Loading the diagram…
              </p>
            }
          >
            <DiagramView diagram={turn.diagram} />
          </Suspense>
        </DiagramBoundary>
      )}
      <button
        type="button"
        onClick={onListen}
        aria-pressed={current}
        aria-busy={preparing}
        className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-semibold border transition-colors ${
          current ? 'bg-blue-600 border-blue-500 text-white' : 'bg-raised hover:bg-raised-hover border-line-strong text-fg'
        }`}
      >
        <span className="w-4 h-4 inline-flex [&>svg]:w-4 [&>svg]:h-4">{preparing ? <LoaderIcon /> : <PlayIcon />}</span>
        <span>{preparing ? 'Generating audio…' : 'Listen'}</span>
      </button>
    </article>
  );
}

/** Paragraphs, `- ` bullets and fenced code, with `[S3.SS2]` citations as links. */
function AnswerText({ brief, text }: { brief: PaperBrief; text: string }): React.JSX.Element {
  const blocks = text.split(/(```[\s\S]*?(?:```|$))/g).filter((block) => block.trim());
  return (
    <div className="space-y-3 text-chrome leading-relaxed">
      {blocks.map((block, index) => {
        if (block.startsWith('```')) {
          const [, language = '', code = ''] = /^```([\w+-]*)\n?([\s\S]*?)(?:```)?$/.exec(block) ?? [];
          return (
            <pre key={index} className="overflow-x-auto rounded-lg bg-black/40 border border-line p-3 text-sm" aria-label={language ? `${language} code` : 'code'}>
              <code>{code.replace(/\n$/, '')}</code>
            </pre>
          );
        }
        return block
          .split(/\n{2,}/)
          .filter((paragraph) => paragraph.trim())
          .map((paragraph, inner) => {
            const lines = paragraph.split('\n').filter((line) => line.trim());
            if (lines.every((line) => /^\s*[-*]\s+/.test(line))) {
              return (
                <ul key={`${index}-${inner}`} className="list-disc pl-5 space-y-1">
                  {lines.map((line, item) => (
                    <li key={item}>
                      <Cited brief={brief} text={line.replace(/^\s*[-*]\s+/, '')} />
                    </li>
                  ))}
                </ul>
              );
            }
            return (
              <p key={`${index}-${inner}`} className="whitespace-pre-wrap">
                <Cited brief={brief} text={paragraph.trim()} />
              </p>
            );
          });
      })}
    </div>
  );
}

function Cited({ brief, text }: { brief: PaperBrief; text: string }): React.JSX.Element {
  return (
    <>
      {splitCitations(text).map((piece, index) => {
        if ('text' in piece) return <React.Fragment key={index}>{piece.text}</React.Fragment>;
        const sections = piece.sectionIds
          .map((id) => sectionById(brief, id))
          .filter((section): section is NonNullable<typeof section> => !!section);
        return (
          <span key={index} className="whitespace-nowrap">
            {sections.map((section) => (
              <CitationLink key={section.id} href={section.url} title={sectionLabel(section)}>
                {citationText(section)}
              </CitationLink>
            ))}
          </span>
        );
      })}
    </>
  );
}

function Chip({ onClick, disabled, children }: { onClick: () => void; disabled: boolean; children: ReactNode }): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="px-3 py-1.5 rounded-full text-sm border border-line-strong bg-raised hover:bg-raised-hover text-fg disabled:opacity-50 disabled:cursor-not-allowed text-left"
    >
      {children}
    </button>
  );
}
