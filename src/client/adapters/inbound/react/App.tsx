import React, { useCallback, useEffect, useRef, useState } from 'react';

import type { SourceKind } from '../../../../shared/domain/contentSource';
import { messageOf } from '../../../../shared/domain/errors';
import type { GroundingSource } from '../../../../shared/domain/groundingSource';
import type { ReadMode } from '../../../../shared/domain/readMode';
import { BRIEF_LAYER_LABEL, briefToMarkdown, briefingScript, type BriefLayer, type PaperBrief } from '../../../../shared/domain/paperBrief';
import { chatAnswerScript, type PaperChatTurn } from '../../../../shared/domain/paperChat';
import { deckScript, type PaperDeck } from '../../../../shared/domain/paperSlides';
import type { VideoProgress } from '../../../../shared/domain/videoJobs';
import { videoNotesToMarkdown } from '../../../../shared/domain/videoNotesMarkdown';
import { plainInlineOf, plainTextOf } from '../../../domain/markdown';
import type { VideoQaTurn } from '../../../../shared/domain/videoQa';
import type { OpenVideo } from '../../../domain/videoDocument';
import { addVideoQaTurn, countPendingAsk } from '../../../domain/videoQa';
import { VideoWorkspace } from './components/video/VideoWorkspace';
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
import {
  formOfSourceLink,
  sourceLinkFromSearch,
  sourceLinkOfForm,
  withSourceLink,
  type SourceLink,
} from '../../../domain/appLink';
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
  /** Set for an analysed video: its notes with times, and what is known about it. */
  video: OpenVideo | null;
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
  const {
    loadContent,
    player,
    library: libraryService,
    study,
    cardSpeaker,
    voices,
    papers,
    paperDecks,
    videoQuestions,
    videoQa,
    createVideoPlayer,
  } = useContainer();

  const controller = useContentForm();
  const narration = useNarration();
  const library = useLibrary();
  const [status, setStatus] = useStatusMessage();

  const [openDocument, setOpenDocument] = useState<OpenDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isFetching, setIsFetching] = useState(false);
  /** Bumped by every load that shows the busy state; only the latest may end it. */
  const fetchOwner = useRef(0);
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

  const textRef = useRef<HTMLDivElement>(null);

  /** The parts of a long video that are done, while the rest are analysed. */
  const [videoProgress, setVideoProgress] = useState<VideoProgress | null>(null);
  const [videoQaHistory, setVideoQaHistory] = useState(() => videoQa.read());
  /** The video a question is on its way for, and the last failed question's video and message. */
  /** Questions still waiting for an answer, and the last failure, per video. */
  const [askingByVideo, setAskingByVideo] = useState<Record<string, number>>({});
  const [askErrors, setAskErrors] = useState<Record<string, string>>({});
  /** Bumped whenever another document opens, so a re-analysis still running knows it is stale. */
  const documentGeneration = useRef(0);
  const [markdownCopied, setMarkdownCopied] = useState(false);
  /** Bumped whenever narration starts, so an embedded video stops. */
  const [videoPauseSignal, setVideoPauseSignal] = useState(0);

  const updatePreferences = useCallback((changes: Partial<ReadingPreferences>) => {
    setPreferences((previous) => ({ ...previous, ...changes }));
  }, []);

  const sleepSecondsRemaining = useSleepTimer(preferences.sleepTimerMinutes, () => {
    player.pause();
    updatePreferences({ sleepTimerMinutes: 0 });
  });

  const togglePlay = useCallback(() => {
    if (narration.state === PlaybackState.Playing || narration.state === PlaybackState.Buffering) player.pause();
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

  const submitForm = useCallback(async (form: ContentForm, pdfFile: File | null) => {
    const problem = validateContentForm(form);
    if (problem) {
      fail(problem);
      return;
    }

    showInAddressBar(sourceLinkOfForm(form));

    setError(null);
    setOpenDocument(null);
    holdPaper(null, false);
    const generation = ++documentGeneration.current;
    player.reset();
    // Fetching can take minutes. What will be read aloud must still start for
    // someone who has put the phone away by then.
    if (form.kind !== 'paper' && !isLearnMode(form.readMode)) player.expect();
    const owner = ++fetchOwner.current;
    // Something else may be opened, and listened to, before this one arrives.
    const isCurrent = () => generation === documentGeneration.current;
    const done = () => {
      if (owner === fetchOwner.current) setIsFetching(false);
    };
    setIsFetching(true);
    setVideoProgress(null);

    try {
      const loaded = await loadContent.execute(commandFor(form, pdfFile, { onVideoProgress: setVideoProgress, isCurrent }));
      done();
      const paper = loaded.paper;
      const entry = libraryService.remember({
        kind: form.kind,
        title: paper?.paper.title ?? describeForm(form),
        url: paper?.paper.absUrl ?? linkedUrl(form),
        pdfUrl: linkedPdfUrl(form),
        text: loaded.text,
        sources: loaded.sources,
        videoSource: loaded.videoSource,
        ...(paper ? { paper } : {}),
        ...(loaded.video ? { video: loaded.video } : {}),
      });
      if (!isCurrent()) {
        // It waits in the library instead, and takes what it last said with it.
        setStatus('');
        return;
      }

      setVideoProgress(null);
      setStudyPack(null);
      setOpenDocument({
        kind: entry.kind,
        readMode: readModeFor(form.readMode),
        // A paper has no Learn mode yet: its brief is the product.
        learning: !paper && isLearnMode(form.readMode),
        title: entry.title,
        text: loaded.text,
        pages: loaded.pages,
        sources: loaded.sources,
        videoSource: loaded.videoSource,
        video: loaded.video,
        url: entry.url,
        pdfUrl: entry.pdfUrl,
        shareLink: paper?.paper.absUrl ?? shareableLink(form),
        paper,
      });

      // The paper's own abstract page is a steadier link than whatever was pasted.
      if (paper) showInAddressBar({ kind: 'paper', src: paper.paper.absUrl });

      // A brief is for reading first. The briefing is put in the player ready
      // to go, but nothing speaks until the reader asks.
      if (paper) {
        setStatus('');
        const script = plainInlineOf(loaded.text);
        holdPaper({ kind: 'layer', layer: 'briefing', script }, false);
        await player.load(script, { autoplay: false });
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
      const learning = isLearnMode(form.readMode);
      setStatus(learning ? '' : 'Generating audio...');

      if (learning) {
        player.reset();
      } else {
        await player.load(narratedText(loaded.text, loaded.video));
      }
    } catch (caught) {
      done();
      if (!isCurrent()) return;
      setVideoProgress(null);
      player.reset();
      fail(messageOf(caught));
    }
  }, [fail, holdPaper, libraryService, loadContent, player, setStatus]);

  const handleSubmit = useCallback(
    () => submitForm(controller.form, controller.pdfFile),
    [controller.form, controller.pdfFile, submitForm],
  );


  /** Analyses the open video again, skipping the cached notes. */
  const handleReanalyze = useCallback(async () => {
    const current = openDocument;
    if (!current?.video || !current.url) return;
    const generation = documentGeneration.current;
    const owner = ++fetchOwner.current;
    // The reader may open something else meanwhile: then this run must leave
    // its progress, status, error and narration alone.
    const isCurrent = () => generation === documentGeneration.current;
    const done = () => {
      if (owner === fetchOwner.current) setIsFetching(false);
    };
    setError(null);
    setIsFetching(true);
    setVideoProgress(null);
    try {
      const loaded = await loadContent.execute({
        kind: 'video',
        url: current.url,
        goal: current.video.goal ?? undefined,
        detail: current.video.detail,
        refresh: true,
        isCurrent,
        onProgress: (progress) => {
          if (isCurrent()) setVideoProgress(progress);
        },
      });
      done();
      if (!isCurrent()) return;
      setVideoProgress(null);
      setOpenDocument((open) => (open ? { ...open, text: loaded.text, pages: loaded.pages, video: loaded.video } : open));
      setStatus('Generating audio...');
      await player.load(loaded.text, { autoplay: false });
      setStatus('');
    } catch (caught) {
      done();
      if (!isCurrent()) return;
      setVideoProgress(null);
      setError(messageOf(caught));
      setStatus('');
    }
  }, [loadContent, openDocument, player, setStatus]);

  const openVideo = openDocument?.video ?? null;
  const videoTurns: VideoQaTurn[] = openVideo ? (videoQaHistory[openVideo.videoId] ?? []) : [];

  const handleAskVideo = useCallback(
    async (question: string): Promise<boolean> => {
      if (!openVideo) return false;
      const { videoId } = openVideo;
      const pending = (by: 1 | -1) => setAskingByVideo((current) => countPendingAsk(current, videoId, by));
      setAskErrors(({ [videoId]: _old, ...rest }) => rest);
      pending(1);
      try {
        const answer = await videoQuestions.askVideo(videoId, question, openVideo.goal);
        const next = addVideoQaTurn(videoQa.read(), videoId, { ...answer, question, at: Date.now() });
        videoQa.write(next);
        setVideoQaHistory(next);
        return true;
      } catch (caught) {
        setAskErrors((errors) => ({ ...errors, [videoId]: messageOf(caught) }));
        return false;
      } finally {
        pending(-1);
      }
    },
    [openVideo, videoQa, videoQuestions],
  );

  const videoMarkdown = useCallback((): string | null => {
    if (!openVideo) return null;
    return videoNotesToMarkdown(openVideo.notes, {
      videoId: openVideo.videoId,
      channel: openVideo.channel,
      durationSeconds: openVideo.durationSeconds,
      analyzedAt: openVideo.analyzedAt || new Date().toISOString(),
      questions: videoQaHistory[openVideo.videoId] ?? [],
    });
  }, [openVideo, videoQaHistory]);

  const handleCopyMarkdown = useCallback(async () => {
    const markdown = videoMarkdown();
    if (!markdown || !(await copyToClipboard(markdown))) return;
    setMarkdownCopied(true);
    setTimeout(() => setMarkdownCopied(false), COPIED_FEEDBACK_MS);
  }, [videoMarkdown]);

  // Video and narration never talk over each other: narration starting stops the video.
  useEffect(() => {
    if (narration.state === PlaybackState.Playing) setVideoPauseSignal((signal) => signal + 1);
  }, [narration.state]);

  /** Shows a brief that was written in the background, from the reading list. */
  const handleOpenPaper = useCallback(
    async (brief: PaperBrief) => {
      documentGeneration.current += 1;
      fetchOwner.current += 1;
      setIsFetching(false);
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
        video: null,
        url: entry.url,
        shareLink: brief.paper.absUrl,
        paper: brief,
      });
      showInAddressBar({ kind: 'paper', src: brief.paper.absUrl });
      const script = plainInlineOf(text);
      holdPaper({ kind: 'layer', layer: 'briefing', script }, false);
      await player.load(script, { autoplay: false });
      document.querySelector('article[aria-label="Paper brief"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [holdPaper, libraryService, player],
  );

  // A "briefs ready" notification opens `/?papers=reading-list`; a shared
  // link (`/?kind=…&src=…`) opens with its source filled in and loading.
  const openedFromAddress = useRef(false);
  useEffect(() => {
    // Strict mode mounts twice in development; the source must load once.
    if (openedFromAddress.current) return;
    openedFromAddress.current = true;

    const link = sourceLinkFromSearch(window.location.search);
    if (link) {
      const form = formOfSourceLink(link);
      controller.load(form);
      void submitForm(form, null);
      return;
    }
    if (new URLSearchParams(window.location.search).has('papers')) controller.setKind('paper');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleOpenEntry = useCallback(
    async (entry: LibraryEntry) => {
      documentGeneration.current += 1;
      // What is still being fetched no longer keeps the app busy.
      fetchOwner.current += 1;
      setIsFetching(false);
      player.reset();
      setLibraryOpen(false);
      setError(null);
      setStudyPack(null);
      showInAddressBar(sourceLinkOfEntry(entry));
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
        video: entry.video ?? null,
        url: entry.url,
        pdfUrl: entry.pdfUrl,
        shareLink: entry.url ?? entry.pdfUrl ?? null,
        paper: entry.paper ?? null,
      });

      if (entry.paper) {
        // Nothing plays, so whatever the previous document's player last
        // announced must not stay on screen.
        setStatus('');
        const script = plainInlineOf(entry.text);
        holdPaper({ kind: 'layer', layer: 'briefing', script }, false);
        await player.load(script, { autoplay: false });
        return;
      }

      setStatus('Generating audio...');
      await player.load(narratedText(entry.text, entry.video ?? null));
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
      ...(openDocument.video ? { video: openDocument.video } : {}),
    });
  }, [openDocument, libraryService]);

  const handleListen = useCallback(
    async (layer: BriefLayer) => {
      if (!openDocument?.paper) return;
      setError(null);
      // Briefs are meant to be plain, but a stray `**` must not be shown or spoken.
      const script = plainInlineOf(briefingScript(openDocument.paper, layer));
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
      const script = plainInlineOf(chatAnswerScript(turn));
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
    // The app's own address opens EchoRead with this source loaded; the
    // source's address is only the fallback, for one that cannot be linked.
    const link = sourceLinkFromSearch(window.location.search) ? window.location.href : openDocument?.shareLink;
    if (!openDocument || !link) return;
    if (!(await copyToClipboard(link))) return;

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
      {/* A video's notes and player take the whole window: the notes read
          better with room, and the player is worth seeing at a real size. */}
      <div className={`w-full ${openDocument?.video && !openDocument.paper && !openDocument.learning ? 'max-w-none' : 'max-w-4xl'}`}>
        <AppHeader onOpenLibrary={() => setLibraryOpen(true)} />

        <SourcePanel
          controller={controller}
          busy={isFetching}
          canSubmit={isSubmittable(controller.form)}
          onSubmit={handleSubmit}
          onOpenPaper={(brief) => void handleOpenPaper(brief)}
        />

        <StatusBanner status={status} error={error ?? narration.error} busy={isBusy} />

        {isFetching && videoProgress?.partial && (
          <div className="mb-8" aria-busy="true">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-subtle mb-2">Video notes so far</h2>
            <VideoWorkspace
              notes={videoProgress.partial}
              videoId={videoProgress.videoId}
              durationSeconds={videoProgress.durationSeconds}
              fontSize={preferences.fontSize}
              pending={videoProgress.chunks}
            />
          </div>
        )}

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
            video={openDocument.video}
            videoTools={
              openDocument.video
                ? {
                    createPlayer: createVideoPlayer,
                    pauseSignal: videoPauseSignal,
                    onVideoPlay: () => player.pause(),
                    qa: {
                      turns: videoTurns,
                      asking: (askingByVideo[openDocument.video.videoId] ?? 0) > 0,
                      error: askErrors[openDocument.video.videoId] ?? null,
                      onAsk: handleAskVideo,
                    },
                    busy: isFetching,
                    markdownCopied,
                    onReanalyze: () => void handleReanalyze(),
                    onDownloadMarkdown: () => {
                      const markdown = videoMarkdown();
                      if (markdown) downloadTextFile(markdownFileName(openDocument.video!), markdown);
                    },
                    onCopyMarkdown: () => void handleCopyMarkdown(),
                  }
                : undefined
            }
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

/**
 * What the narrator reads for an opened document. The document panel draws a
 * summary's Markdown as structure and highlights against its plain text, so
 * the voice reads that same plain text — the offsets agree, and nobody hears
 * the asterisks. A video's text is its notes, already plain and shown elsewhere.
 */
function narratedText(text: string, video: unknown): string {
  return video ? text : plainTextOf(text);
}

/** A file name from the video's title, safe on every system. */
function markdownFileName(video: OpenVideo): string {
  const base = video.notes.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return `${base || video.videoId}.md`;
}

/** Maps the validated form onto the command the use case understands. */
function commandFor(
  form: ContentForm,
  pdfFile: File | null,
  { onVideoProgress, isCurrent }: { onVideoProgress: (progress: VideoProgress) => void; isCurrent: () => boolean },
): LoadContentCommand {
  switch (form.kind) {
    case 'url':
      return { kind: 'url', url: form.url, readMode: readModeFor(form.readMode) };
    case 'video':
      return {
        kind: 'video',
        url: form.url,
        goal: form.videoGoal.trim() || undefined,
        detail: form.videoDetail,
        onProgress: onVideoProgress,
        isCurrent,
      };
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

/**
 * Keeps the open source in the address bar, so the address is a link that
 * opens the app with it. Replaces rather than pushes: Back leaves the app as
 * it always did instead of stepping through every source read.
 */
function showInAddressBar(link: SourceLink | null): void {
  const search = withSourceLink(window.location.search, link);
  if (search === window.location.search) return;
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}${window.location.hash}`);
}

/** The link for something reopened from the library, when it has an address. */
function sourceLinkOfEntry(entry: LibraryEntry): SourceLink | null {
  switch (entry.kind) {
    case 'url':
    case 'paper':
      return entry.url ? { kind: entry.kind, src: entry.url } : null;
    case 'video':
      if (!entry.url) return null;
      return {
        kind: 'video',
        src: entry.url,
        ...(entry.video?.goal ? { goal: entry.video.goal } : {}),
        ...(entry.video?.detail === 'high' ? { detail: 'high' as const } : {}),
      };
    case 'pdf':
      return entry.pdfUrl ? { kind: 'pdf', src: entry.pdfUrl } : null;
    case 'text':
      return null;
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

