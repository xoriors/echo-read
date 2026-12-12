import React, { useCallback, useEffect, useRef, useState } from 'react';

import type { SourceKind } from '../../../../shared/domain/contentSource';
import { messageOf } from '../../../../shared/domain/errors';
import type { GroundingSource } from '../../../../shared/domain/groundingSource';
import type { ReadMode } from '../../../../shared/domain/readMode';
import { BRIEF_LAYER_LABEL, briefToMarkdown, briefingScript, type BriefLayer, type PaperBrief } from '../../../../shared/domain/paperBrief';
import { chatAnswerScript, type PaperChatTurn } from '../../../../shared/domain/paperChat';
import { deckScript, type PaperDeck } from '../../../../shared/domain/paperSlides';
import type { VideoNotes } from '../../../../shared/domain/videoNotes';
import type { LoadContentCommand } from '../../../application/usecases/loadContent';
import type { LibraryEntry } from '../../../domain/library';
import type {
  ScheduledCardResponse,
  ScheduledQuizResponse,
  StudyPackResponse,
} from '../../../../shared/contracts/api';
import type { DocumentPage } from '../../../../shared/domain/page';
import { PlaybackState } from '../../../domain/playback';
import {
  describeForm,
  isSubmittable,
  pdfSelectionOf,
  shareableLink,
  validateContentForm,
  type ContentForm,
} from '../../../domain/contentForm';
import { isLearnMode, readModeFor } from '../../../domain/documentMode';
import { LocalFilePdfSource, RemotePdfSource } from '../../outbound/pdf/browserPdfSources';
import { copyToClipboard, downloadTextFile } from '../../outbound/browser/browserApis';
import { AppHeader } from './components/AppHeader';
import { DocumentPanel } from './components/DocumentPanel';
import { PaperPanel } from './components/PaperPanel';
import { BuildStamp } from './components/BuildStamp';
import { LibraryDrawer } from './components/LibraryDrawer';
import { PlayerControls, type ReadingPreferences } from './components/PlayerControls';
import { SourcePanel } from './components/sources/SourcePanel';
import { DuePanel } from './components/study/DuePanel';
import { StudyPanel } from './components/study/StudyPanel';
import { StatusBanner } from './components/StatusBanner';
import { useContainer } from './ContainerContext';
import { useAutoScroll } from './hooks/useAutoScroll';
import { useContentForm } from './hooks/useContentForm';
import { useLibrary } from './hooks/useLibrary';
import { useNarration } from './hooks/useNarration';
import { useSleepTimer } from './hooks/useSleepTimer';
import { useStatusMessage } from './hooks/useStatusMessage';
import { chatKey } from '../../../domain/paperChats';

const DOWNLOAD_FILE_NAME = 'EchoRead_Document.txt';
const COPIED_FEEDBACK_MS = 2_000;

/** What is currently on screen, once a source has been turned into text. */
interface OpenDocument {
  kind: SourceKind;
  readMode: ReadMode;
  /** Chosen as "Learn" rather than a read mode, so the study panel opens. */
  learning: boolean;
  title: string;
  text: string;
  /** What the study pack cites. One page for sources that have no real pages. */
  pages: DocumentPage[];
  sources: GroundingSource[];
  videoSource: GroundingSource | null;
  /** Only for a video that was just analyzed. History keeps the plain text only. */
  notes: VideoNotes | null;
  videoId: string | null;
  url?: string;
  pdfUrl?: string;
  shareLink: string | null;
  /** Set for a research paper, which is shown as a layered brief instead of text. */
  paper: PaperBrief | null;
}

const DEFAULT_PREFERENCES: ReadingPreferences = {
  fontSize: 20,
  autoScroll: false,
  highlight: false,
  tapToSeek: false,
  sleepTimerMinutes: 0,
};

/** What of an open paper the player holds, and the exact script it was given. */
type HeldPaper =
  | { kind: 'layer'; layer: BriefLayer; script: string }
  | { kind: 'answer'; turn: PaperChatTurn; script: string }
  | { kind: 'slides'; script: string };

/**
 * The driving adapter: it wires user gestures to use cases and renders the
 * resulting state. Every decision it makes is about presentation — retrieving,
 * chunking, synthesising and remembering all happen behind ports.
 */

export default function App(): React.JSX.Element {
  const { loadContent, player, library: libraryService, study, cardSpeaker, voices, papers, paperDecks } = useContainer();

  const controller = useContentForm();
  const narration = useNarration();
  const library = useLibrary();
  const [status, setStatus] = useStatusMessage();

  const [openDocument, setOpenDocument] = useState<OpenDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isFetching, setIsFetching] = useState(false);
  const [isLibraryOpen, setLibraryOpen] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [studyPack, setStudyPack] = useState<StudyPackResponse | null>(null);
  const [isGeneratingPack, setGeneratingPack] = useState(false);
  const [dueCards, setDueCards] = useState<ScheduledCardResponse[]>([]);
  const [dueQuestions, setDueQuestions] = useState<ScheduledQuizResponse[]>([]);
  const [preferences, setPreferences] = useState<ReadingPreferences>(DEFAULT_PREFERENCES);
  /** What of an open paper the player holds: a brief layer or a chat answer, with the script it was given. */
  const [heldPaper, setHeldPaper] = useState<HeldPaper | null>(null);
  /** Set once the reader starts listening to a paper, cleared by Stop or a new document. */
  const [readingAlong, setReadingAlong] = useState(false);
  const holdPaper = useCallback((held: HeldPaper | null, listening: boolean) => {
    setHeldPaper(held);
    setReadingAlong(listening);
  }, []);

  const textRef = useRef<HTMLParagraphElement>(null);

  const updatePreferences = useCallback((changes: Partial<ReadingPreferences>) => {
    setPreferences((previous) => ({ ...previous, ...changes }));
  }, []);

  const sleepSecondsRemaining = useSleepTimer(preferences.sleepTimerMinutes, () => {
    player.pause();
    updatePreferences({ sleepTimerMinutes: 0 });
  });

  const togglePlay = useCallback(() => {
    if (narration.state === PlaybackState.Playing) player.pause();
    else {
      setReadingAlong(true);
      void player.resume();
    }
  }, [narration.state, player]);

  // Space is the usual play/pause key for a player, but it also types a space
  // and activates a focused button — so it is only claimed when the reader is
  // not typing and has not focused a control.
  useEffect(() => {
    if (!narration.isLoaded) return;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.code !== 'Space' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;

      event.preventDefault();
      togglePlay();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [narration.isLoaded, togglePlay]);

  useAutoScroll({
    enabled: preferences.autoScroll,
    progress: narration.documentProgress,
    textRef,
    onManualScroll: useCallback(() => updatePreferences({ autoScroll: false }), [updatePreferences]),
  });

  const fail = useCallback(
    (message: string) => {
      setError(message);
      setStatus('');
      setIsFetching(false);
    },
    [setStatus],
  );

  const handleSubmit = useCallback(async () => {
    const problem = validateContentForm(controller.form);
    if (problem) {
      fail(problem);
      return;
    }

    setError(null);
    setOpenDocument(null);
    holdPaper(null, false);
    player.reset();
    setIsFetching(true);

    try {
      const loaded = await loadContent.execute(commandFor(controller.form, controller.pdfFile));
      const paper = loaded.paper;
      const entry = libraryService.remember({
        kind: controller.form.kind,
        title: paper?.paper.title ?? describeForm(controller.form),
        url: paper?.paper.absUrl ?? linkedUrl(controller.form),
        pdfUrl: linkedPdfUrl(controller.form),
        text: loaded.text,
        sources: loaded.sources,
        videoSource: loaded.videoSource,
        ...(paper ? { paper } : {}),
      });

      setStudyPack(null);
      setOpenDocument({
        kind: entry.kind,
        readMode: readModeFor(controller.form.readMode),
        // A paper has no Learn mode yet: its brief is the product.
        learning: !paper && isLearnMode(controller.form.readMode),
        title: entry.title,
        text: loaded.text,
        pages: loaded.pages,
        sources: loaded.sources,
        videoSource: loaded.videoSource,
        notes: loaded.notes,
        videoId: loaded.videoId,
        url: entry.url,
        pdfUrl: entry.pdfUrl,
        shareLink: paper?.paper.absUrl ?? shareableLink(controller.form),
        paper,
      });

      setIsFetching(false);

      // A brief is for reading first. The briefing is put in the player ready
      // to go, but nothing speaks until the reader asks.
      if (paper) {
        setStatus('');
        holdPaper({ kind: 'layer', layer: 'briefing', script: loaded.text }, false);
        await player.load(loaded.text, { autoplay: false });
        return;
      }

      // Learning is not listening. The document is not handed to the narration
      // player at all: nothing in the study panel plays it — cards and
      // questions speak through their own output — so loading it would only
      // put a transport for the whole document under a deck, offering to read
      // aloud the very text the reader asked to be quizzed on instead.
      //
      // `reset` rather than a skipped call, because a document read a moment
      // ago would otherwise leave its player sitting there.
      const learning = isLearnMode(controller.form.readMode);
      setStatus(learning ? '' : 'Generating audio...');

      if (learning) {
        player.reset();
      } else {
        await player.load(loaded.text);
      }
    } catch (caught) {
      fail(messageOf(caught));
    }
  }, [controller.form, controller.pdfFile, fail, holdPaper, libraryService, loadContent, player, setStatus]);

  /** Shows a brief that was written in the background, from the reading list. */
  const handleOpenPaper = useCallback(
    async (brief: PaperBrief) => {
      setError(null);
      setStudyPack(null);
      player.reset();
      const text = briefingScript(brief, 'briefing');
      const sources = [{ uri: brief.paper.absUrl, title: brief.paper.title }];
      const entry = libraryService.remember({
        kind: 'paper',
        title: brief.paper.title,
        url: brief.paper.absUrl,
        text,
        sources,
        videoSource: null,
        paper: brief,
      });
      setOpenDocument({
        kind: 'paper',
        readMode: 'full',
        learning: false,
        title: entry.title,
        text,
        pages: [{ number: 1, text }],
        sources,
        videoSource: null,
        notes: null,
        videoId: null,
        url: entry.url,
        shareLink: brief.paper.absUrl,
        paper: brief,
      });
      holdPaper({ kind: 'layer', layer: 'briefing', script: text }, false);
      await player.load(text, { autoplay: false });
      document.querySelector('article[aria-label="Paper brief"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [holdPaper, libraryService, player],
  );

  // A "briefs ready" notification opens `/?papers=reading-list`.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('papers')) controller.setKind('paper');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleOpenEntry = useCallback(
    async (entry: LibraryEntry) => {
      setLibraryOpen(false);
      setError(null);
      setStudyPack(null);
      setOpenDocument({
        kind: entry.kind,
        readMode: 'full',
        // Opening from history resumes reading; Learn is chosen per request.
        learning: false,
        title: entry.title,
        text: entry.text,
        // A library entry keeps its text, not its pages, so citations fall
        // back to the whole document.
        pages: [{ number: 1, text: entry.text }],
        sources: entry.sources,
        videoSource: entry.videoSource,
        notes: null,
        videoId: null,
        url: entry.url,
        pdfUrl: entry.pdfUrl,
        shareLink: entry.url ?? entry.pdfUrl ?? null,
        paper: entry.paper ?? null,
      });

      if (entry.paper) {
        // Nothing plays, so whatever the previous document's player last
        // announced must not stay on screen.
        setStatus('');
        holdPaper({ kind: 'layer', layer: 'briefing', script: entry.text }, false);
        await player.load(entry.text, { autoplay: false });
        return;
      }

      setStatus('Generating audio...');
      await player.load(entry.text);
    },
    [holdPaper, player, setStatus],
  );

  const handleSaveForLater = useCallback(() => {
    if (!openDocument) return;
    libraryService.saveForLater({
      kind: openDocument.kind,
      title: openDocument.title,
      url: openDocument.url,
      pdfUrl: openDocument.pdfUrl,
      text: openDocument.text,
      sources: openDocument.sources,
      videoSource: openDocument.videoSource,
      ...(openDocument.paper ? { paper: openDocument.paper } : {}),
    });
  }, [openDocument, libraryService]);

  const handleListen = useCallback(
    async (layer: BriefLayer) => {
      if (!openDocument?.paper) return;
      setError(null);
      const script = briefingScript(openDocument.paper, layer);
      holdPaper({ kind: 'layer', layer, script }, true);
      setStatus('Generating audio...');
      await player.load(script);
    },
    [holdPaper, openDocument, player, setStatus],
  );

  const handleListenAnswer = useCallback(
    async (turn: PaperChatTurn) => {
      if (!openDocument?.paper) return;
      setError(null);
      const script = chatAnswerScript(turn);
      holdPaper({ kind: 'answer', turn, script }, true);
      setStatus('Generating audio...');
      await player.load(script);
    },
    [holdPaper, openDocument, player, setStatus],
  );

  const listenToSlides = useCallback(
    async (deck: PaperDeck, fromSlide: number) => {
      if (!openDocument?.paper) return;
      setError(null);
      const { script, offsets } = deckScript(deck);
      const start = offsets[fromSlide] ?? 0;
      // The same deck already loaded: move the voice, keeping the speech made so far.
      if (narration.isLoaded && heldPaper?.kind === 'slides' && heldPaper.script === script) {
        setReadingAlong(true);
        player.playFromCharacter(start);
        return;
      }
      holdPaper({ kind: 'slides', script }, true);
      setStatus('Generating audio...');
      await player.load(script, { autoplay: start === 0 });
      if (start > 0) player.playFromCharacter(start);
    },
    [heldPaper, holdPaper, narration.isLoaded, openDocument, player, setStatus],
  );
  const handleListenSlides = useCallback(
    (deck: PaperDeck, fromSlide: number) => void listenToSlides(deck, fromSlide),
    [listenToSlides],
  );

  /** The brief as Markdown, with the paper's figures when they can be had. */
  const handleDownloadBrief = useCallback(
    async (brief: PaperBrief) => {
      const figures = await papers.figures(chatKey(brief)).catch(() => []);
      const deck = paperDecks.read().byPaper[chatKey(brief)] ?? null;
      downloadTextFile(`arXiv-${brief.paper.arxivId}-brief.md`, briefToMarkdown(brief, figures, deck));
    },
    [paperDecks, papers],
  );

  const handleCopyLink = useCallback(async () => {
    if (!openDocument?.shareLink) return;
    if (!(await copyToClipboard(openDocument.shareLink))) return;

    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), COPIED_FEEDBACK_MS);
  }, [openDocument]);

  const handleGeneratePack = useCallback(async () => {
    if (!openDocument) return;

    setError(null);
    setGeneratingPack(true);
    try {
      setStudyPack(await study.generate(openDocument.title, openDocument.kind, openDocument.pages));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setGeneratingPack(false);
    }
  }, [openDocument, study]);

  const refreshDueCards = useCallback(async () => {
    try {
      const { cards, questions } = await study.due();
      setDueCards(cards);
      setDueQuestions(questions);
    } catch {
      // A missing queue is not worth interrupting a reader over; the banner
      // simply stays hidden.
    }
  }, [study]);

  // Asked for on arrival, not when a document is opened.
  //
  // Spacing only pays off across sessions, and the schedule used to be
  // invisible until a reader pasted the original document back in and chose
  // Learn — so their own decks were unreachable without first reproducing the
  // thing the decks came from. The queue is the reason to return, so it has to
  // be there before there is anything to return *to*.
  useEffect(() => {
    void refreshDueCards();
  }, [refreshDueCards]);

  const handleGrade = useCallback(
    (cardId: string, rating: number) => {
      void study
        .grade(cardId, rating)
        .then(refreshDueCards)
        .catch((caught: unknown) => setError(messageOf(caught)));
    },
    [study, refreshDueCards],
  );

  // The queue is re-read after answering, so the count reflects what is left.
  const handleAnswerQuestion = useCallback(
    async (quizItemId: string, chosenIndex: number) => {
      const result = await study.answerQuestion(quizItemId, chosenIndex);
      void refreshDueCards();
      return result;
    },
    [study, refreshDueCards],
  );

  // Errors surface inside the panel, beside the answer they belong to, rather
  // than in the page banner: the learner is mid-sentence in a textarea.
  const handleCheckExplanation = useCallback(
    (explanationId: string, answer: string) => study.checkExplanation(explanationId, answer),
    [study],
  );

  const canControlPlayback = narration.isLoaded && narration.state !== PlaybackState.Buffering && !isFetching;
  const isBusy = isFetching || narration.state === PlaybackState.Buffering;

  return (
    <div className="bg-page min-h-screen text-fg font-sans flex flex-col items-center p-4 sm:p-6 md:p-8">
      <div className="w-full max-w-4xl">
        <AppHeader onOpenLibrary={() => setLibraryOpen(true)} />

        <SourcePanel
          controller={controller}
          busy={isFetching}
          canSubmit={isSubmittable(controller.form)}
          onSubmit={handleSubmit}
          onOpenPaper={(brief) => void handleOpenPaper(brief)}
        />

        <StatusBanner status={status} error={error ?? narration.error} busy={isBusy} />

        {/* Only when nothing is open: a reader who has just fetched something
            came here to read it, and the study panel carries its own due
            banner for anyone already in Learn. */}
        {!openDocument && !isFetching && (
          <DuePanel
            cards={dueCards}
            questions={dueQuestions}
            onGrade={handleGrade}
            onAnswer={handleAnswerQuestion}
            onSpeakCard={(front, back) => void cardSpeaker.speakCard(front, back)}
            onSpeakQuestion={(stem, options) => void cardSpeaker.speakQuestion(stem, options)}
            onSpeakAnswer={(answer, rationale) => void cardSpeaker.speakAnswer(answer, rationale)}
          />
        )}

        {openDocument?.learning && (
          <StudyPanel
            pack={studyPack}
            isGenerating={isGeneratingPack}
            onGenerate={() => void handleGeneratePack()}
            onGrade={handleGrade}
            // Speaks through its own output rather than the narration player,
            // so hearing a card cannot discard the document being read.
            onSpeakCard={(front, back) => void cardSpeaker.speakCard(front, back)}
            onSpeakQuestion={(stem, options) => void cardSpeaker.speakQuestion(stem, options)}
            onSpeakAnswer={(answer, rationale) => void cardSpeaker.speakAnswer(answer, rationale)}
            onCheckExplanation={handleCheckExplanation}
            dueCards={dueCards}
          />
        )}

        {openDocument?.paper && !openDocument.learning && (
          <PaperPanel
            brief={openDocument.paper}
            loadedLayer={narration.isLoaded && heldPaper?.kind === 'layer' ? heldPaper.layer : null}
            preparing={narration.state === PlaybackState.Buffering}
            listeningTo={narration.isLoaded && heldPaper?.kind === 'answer' ? heldPaper.turn.at : null}
            onListenAnswer={handleListenAnswer}
            slidesProgress={narration.isLoaded && readingAlong && heldPaper?.kind === 'slides' ? narration.documentProgress : null}
            onListenSlides={handleListenSlides}
            playing={narration.state === PlaybackState.Playing}
            onTogglePlay={togglePlay}
            readAlong={
              // Slides follow the voice themselves; the script is not shown again.
              narration.isLoaded && readingAlong && heldPaper && heldPaper.kind !== 'slides'
                ? {
                    label: heldPaper.kind === 'answer' ? 'Answer' : BRIEF_LAYER_LABEL[heldPaper.layer],
                    placement: heldPaper.kind === 'answer' ? 'chat' : 'top',
                    text: heldPaper.script,
                    progress: narration.documentProgress,
                    highlight: preferences.highlight && narration.durationSeconds > 0,
                    tapToSeek: preferences.tapToSeek,
                    textRef,
                    onSeekToCharacter: (index) => player.playFromCharacter(index),
                  }
                : null
            }
            fontSize={preferences.fontSize}
            linkCopied={linkCopied}
            onListen={(layer) => void handleListen(layer)}
            onCopyLink={handleCopyLink}
            onSaveForLater={handleSaveForLater}
            onDownload={() => void handleDownloadBrief(openDocument.paper!)}
          />
        )}

        {openDocument && !openDocument.paper && !openDocument.learning && (
          <DocumentPanel
            text={openDocument.text}
            sources={openDocument.sources}
            videoSource={openDocument.videoSource}
            notes={openDocument.notes}
            videoId={openDocument.videoId}
            kind={openDocument.kind}
            readMode={openDocument.readMode}
            progress={narration.documentProgress}
            highlight={preferences.highlight && narration.durationSeconds > 0}
            tapToSeek={preferences.tapToSeek}
            fontSize={preferences.fontSize}
            shareableLink={openDocument.shareLink}
            linkCopied={linkCopied}
            textRef={textRef}
            onCopyLink={handleCopyLink}
            onSaveForLater={handleSaveForLater}
            onDownload={() => downloadTextFile(DOWNLOAD_FILE_NAME, openDocument.text)}
            onSeekToCharacter={(index) => player.playFromCharacter(index)}
          />
        )}

        {narration.isLoaded && (
          <PlayerControls
            narration={narration}
            voices={voices}
            preferences={preferences}
            sleepSecondsRemaining={sleepSecondsRemaining}
            enabled={canControlPlayback}
            onTogglePlay={togglePlay}
            onStop={() => {
              setReadingAlong(false);
              player.stop();
            }}
            onRewind={() => player.rewind()}
            onNext={() => player.skipToNextChunk()}
            onSeek={(seconds) => player.seekTo(seconds)}
            onVoiceChange={(voice) => void player.setVoice(voice)}
            onSpeedChange={(speed) => player.setSpeed(speed)}
            onPreferencesChange={updatePreferences}
          />
        )}

        <BuildStamp />
      </div>

      <LibraryDrawer
        library={library}
        open={isLibraryOpen}
        onClose={() => setLibraryOpen(false)}
        onOpenEntry={(entry) => void handleOpenEntry(entry)}
      />
    </div>
  );
}

/** Maps the validated form onto the command the use case understands. */
function commandFor(form: ContentForm, pdfFile: File | null): LoadContentCommand {
  switch (form.kind) {
    case 'url':
      return { kind: 'url', url: form.url, readMode: readModeFor(form.readMode) };
    case 'video':
      return { kind: 'video', url: form.url };
    case 'paper':
      return { kind: 'paper', input: form.url };
    case 'text':
      return { kind: 'text', text: form.pastedText, readMode: readModeFor(form.readMode) };
    case 'pdf':
      return {
        kind: 'pdf',
        source: form.pdf.method === 'url' ? new RemotePdfSource(form.pdf.url) : new LocalFilePdfSource(pdfFile!),
        readMode: readModeFor(form.readMode),
        selection: pdfSelectionOf(form.pdf),
      };
  }
}

function linkedUrl(form: ContentForm): string | undefined {
  return form.kind === 'url' || form.kind === 'video' ? form.url : undefined;
}

function linkedPdfUrl(form: ContentForm): string | undefined {
  return form.kind === 'pdf' && form.pdf.method === 'url' ? form.pdf.url : undefined;
}

/**
 * Whether a key event came from somewhere a space belongs — a field, or a
 * control that space would activate. Editable hosts report `isContentEditable`.
 */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;

  return ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(target.tagName);
}

