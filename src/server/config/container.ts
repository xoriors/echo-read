import { BrowserlessArticleFetcher } from '../adapters/outbound/article/browserlessArticleFetcher';
import { FallbackArticleFetcher } from '../adapters/outbound/article/fallbackArticleFetcher';
import { HttpArticleFetcher } from '../adapters/outbound/article/httpArticleFetcher';
import { JinaArticleFetcher } from '../adapters/outbound/article/jinaArticleFetcher';
import { ArxivListingFeed } from '../adapters/outbound/arxiv/arxivListingFeed';
import { ArxivPaperSource } from '../adapters/outbound/arxiv/arxivPaperSource';
import { CachingPaperSource } from '../application/cachingPaperSource';
import { HuggingFaceDailyFeed } from '../adapters/outbound/huggingface/huggingFaceDailyFeed';
import { SqliteReadingListRepository } from '../adapters/outbound/sqlite/sqliteReadingListRepository';
import { PaperBriefQueue } from '../application/paperBriefQueue';
import type { ReadingListRepository } from '../application/ports/readingListRepository';
import { DiscoverPapersUseCase } from '../application/usecases/discoverPapers';
import { GeminiClientProvider } from '../adapters/outbound/gemini/geminiClient';
import { GeminiContentAnalyzer } from '../adapters/outbound/gemini/geminiContentAnalyzer';
import {
  DEFAULT_THINKING_BY_TASK,
  DEFAULT_TTS_MODEL_CHAIN,
  textModelsFor,
  type TextTask,
} from '../adapters/outbound/gemini/geminiModels';
import { GeminiSpeechSynthesizer } from '../adapters/outbound/gemini/geminiSpeechSynthesizer';
import { ConsoleLogger } from '../adapters/outbound/logging/consoleLogger';
import { migrate } from '../adapters/outbound/sqlite/migrations';
import { SqliteDatabaseProvider } from '../adapters/outbound/sqlite/sqliteDatabase';
import { SqliteStudyRepository } from '../adapters/outbound/sqlite/sqliteStudyRepository';
import { SqliteVideoAnalysisCache } from '../adapters/outbound/sqlite/sqliteVideoAnalysisCache';
import { SqliteVideoChunkCache } from '../adapters/outbound/sqlite/sqliteVideoChunkCache';
import { SqliteProcessedContentCache } from '../adapters/outbound/sqlite/sqliteProcessedContentCache';
import { SponsorBlockSegmentSource } from '../adapters/outbound/sponsorblock/sponsorBlockSegmentSource';
import { AskVideoUseCase } from '../application/usecases/askVideo';
import { VideoJobs } from '../application/videoJobs';
import { YoutubeDurationFetcher } from '../adapters/outbound/youtube/youtubeDurationFetcher';
import type { Logger } from '../application/ports/logger';
import { AskPaperUseCase } from '../application/usecases/askPaper';
import { BriefPaperUseCase } from '../application/usecases/briefPaper';
import { PaperFiguresUseCase } from '../application/usecases/paperFigures';
import { PaperSlidesUseCase } from '../application/usecases/paperSlides';
import { AnalyzeVideoUseCase } from '../application/usecases/analyzeVideo';
import { ReadArticleUseCase } from '../application/usecases/readArticle';
import { ReadPdfUseCase } from '../application/usecases/readPdf';
import { SpeakTextUseCase } from '../application/usecases/speakText';
import { SummarizeTextUseCase } from '../application/usecases/summarizeText';
import { BuildStudyPackUseCase } from '../application/usecases/buildStudyPack';
import { CheckExplanationUseCase } from '../application/usecases/checkExplanation';
import { SendRemindersUseCase } from '../application/usecases/sendReminders';
import { VapidPushSender } from '../adapters/outbound/push/vapidPushSender';
import type { PushSender } from '../application/ports/pushSender';
import type { StudyRepository } from '../application/ports/studyRepository';
import type { ServerConfig } from './environment';
import { YoutubeTitleFetcher } from '../adapters/outbound/youtube/youtubeTitleFetcher';

export interface ServerContainer {
  logger: Logger;
  /** Opened on first use; a broken data directory is not a boot failure. */
  database: SqliteDatabaseProvider;
  useCases: {
    readArticle: ReadArticleUseCase;
    analyzeVideo: AnalyzeVideoUseCase;
    askVideo: AskVideoUseCase;
    videoJobs: VideoJobs;
    summarizeText: SummarizeTextUseCase;
    readPdf: ReadPdfUseCase;
    briefPaper: BriefPaperUseCase;
    askPaper: AskPaperUseCase;
    paperFigures: PaperFiguresUseCase;
    paperSlides: PaperSlidesUseCase;
    discoverPapers: DiscoverPapersUseCase;
    speakText: SpeakTextUseCase;
    buildStudyPack: BuildStudyPackUseCase;
    checkExplanation: CheckExplanationUseCase;
    sendReminders: SendRemindersUseCase;
  };
  studyRepository: StudyRepository;
  /** First choice of the study job's model chain, as configured. */
  studyModel: string;
  pushSender: PushSender;
  /** The reading list, which is also the queue the brief worker drains. */
  readingList: ReadingListRepository;
  briefQueue: PaperBriefQueue;
}

/**
 * Composition root for the server hexagon: the one module that knows both the
 * ports and the concrete adapters behind them. Swapping a provider is an edit
 * here and nowhere else.
 */
export function createServerContainer(config: ServerConfig): ServerContainer {
  const logger = new ConsoleLogger(config.isProduction ? 'info' : 'debug');

  const database = new SqliteDatabaseProvider(config.dataDir);

  // Migrating at boot is safe because a volume attaches to one machine, so
  // there is exactly one writer. Failing here must not take the server down:
  // narration does not need storage, and a reader should still be able to
  // listen to a document while study features are unavailable.
  try {
    const { applied, skipped } = migrate(database.get());
    logger.info('Storage ready', { file: database.file, applied, alreadyApplied: skipped.length });
  } catch (error) {
    logger.error('Storage unavailable; study features are disabled', {
      file: database.file,
      reason: (error as Error).message,
    });
  }

  const geminiClients = new GeminiClientProvider(config.geminiApiKey);

  // Each job has its own model chain (see geminiModels), tried in order, so an
  // overloaded model is retried a few times and then abandoned for the next.
  const analyzerFor = (task: TextTask): GeminiContentAnalyzer =>
    new GeminiContentAnalyzer(
      geminiClients,
      logger,
      textModelsFor(task, { byTask: config.geminiTaskModels, shared: config.geminiTextModels }),
      DEFAULT_THINKING_BY_TASK[task],
    );
  const readingAnalyzer = analyzerFor('reading');
  const briefAnalyzer = analyzerFor('brief');
  const rankingAnalyzer = analyzerFor('ranking');
  const studyAnalyzer = analyzerFor('study');
  const chatAnalyzer = analyzerFor('chat');
  const deepChatAnalyzer = analyzerFor('deep');
  const synthesizer = new GeminiSpeechSynthesizer(
    geminiClients,
    logger,
    config.geminiTtsModels.length > 0 ? config.geminiTtsModels : DEFAULT_TTS_MODEL_CHAIN,
  );

  // Cheapest first: reader proxy, then a plain GET, then a real browser.
  const articleFetcher = new FallbackArticleFetcher(
    [
      new JinaArticleFetcher(logger),
      new HttpArticleFetcher(logger),
      new BrowserlessArticleFetcher(config.browserlessApiKey),
    ],
    logger,
  );

  const studyRepository = new SqliteStudyRepository(database);
  const videoAnalysisCache = new SqliteVideoAnalysisCache(database);
  const processedCache = new SqliteProcessedContentCache(database);
  const pushSender = new VapidPushSender(config.vapidPrivateKey, config.vapidSubject, logger);

  // One cache for every paper use case: a brief, then questions about it.
  const paperSource = new CachingPaperSource(new ArxivPaperSource(logger));
  const briefPaper = new BriefPaperUseCase(paperSource, briefAnalyzer, logger, undefined, processedCache);
  const askPaper = new AskPaperUseCase(paperSource, chatAnalyzer, logger, deepChatAnalyzer);
  const readingList = new SqliteReadingListRepository(database);
  const briefQueue = new PaperBriefQueue(readingList, briefPaper, pushSender, logger);

  const analyzeVideo = new AnalyzeVideoUseCase(
    readingAnalyzer,
    videoAnalysisCache,
    new YoutubeTitleFetcher(logger),
    new YoutubeDurationFetcher(config.youtubeApiKey, logger),
    logger,
    {
      sponsorSegments: new SponsorBlockSegmentSource(logger),
      chunkCache: new SqliteVideoChunkCache(database),
      // The summary of a long video's parts is a short text job.
      reducer: readingAnalyzer,
    },
  );

  return {
    logger,
    database,
    useCases: {
      readArticle: new ReadArticleUseCase(articleFetcher, readingAnalyzer, logger, processedCache),
      analyzeVideo,
      // Notes are asked as text with the chat model; the video itself with the model that analysed it.
      askVideo: new AskVideoUseCase(chatAnalyzer, readingAnalyzer, videoAnalysisCache, logger),
      videoJobs: new VideoJobs(analyzeVideo, logger),
      summarizeText: new SummarizeTextUseCase(readingAnalyzer, processedCache, logger),
      readPdf: new ReadPdfUseCase(readingAnalyzer, processedCache, logger),
      briefPaper,
      askPaper,
      paperFigures: new PaperFiguresUseCase(paperSource),
      // A deck is a brief-sized read of the whole paper: the brief's model and effort.
      paperSlides: new PaperSlidesUseCase(paperSource, briefAnalyzer, logger),
      discoverPapers: new DiscoverPapersUseCase([new HuggingFaceDailyFeed(), new ArxivListingFeed()], rankingAnalyzer, logger),
      speakText: new SpeakTextUseCase(synthesizer),
      buildStudyPack: new BuildStudyPackUseCase(studyAnalyzer, logger),
      checkExplanation: new CheckExplanationUseCase(studyAnalyzer, logger),
      sendReminders: new SendRemindersUseCase(studyRepository, pushSender, logger),
    },
    studyRepository,
    studyModel: studyAnalyzer.models[0],
    pushSender,
    readingList,
    briefQueue,
  };
}
