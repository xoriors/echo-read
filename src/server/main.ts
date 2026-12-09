import { createHttpServer } from './adapters/inbound/http/httpServer';
import { createServerContainer } from './config/container';
import { loadServerConfig } from './config/environment';

/** Process entry point: read the environment, wire the hexagon, listen. */
async function main(): Promise<void> {
  const config = loadServerConfig();
  const { logger, useCases, studyRepository, studyModel, pushSender, readingList, briefQueue } =
    createServerContainer(config);

  const app = await createHttpServer({
    useCases,
    studyRepository,
    studyModel,
    logger,
    isProduction: config.isProduction,
    sessionSecret: config.sessionSecret,
    push: {
      sendReminders: useCases.sendReminders,
      pushSender,
      reminderSecret: config.reminderSecret,
    },
    googleClientId: config.googleClientId,
    papers: { discoverPapers: useCases.discoverPapers, readingList, briefQueue, askPaper: useCases.askPaper, paperFigures: useCases.paperFigures, paperSlides: useCases.paperSlides },
  });

  // Briefs a stopped machine left half written are picked up again. Storage
  // may be unavailable; that costs the reading list, not the server.
  briefQueue.start().catch((error: unknown) => logger.warn('Paper brief queue not started', { reason: String(error) }));

  logger.info('Review reminders', {
    configured: pushSender.applicationServerKey !== null,
    triggerable: config.reminderSecret !== undefined,
  });

  app.listen(config.port, '0.0.0.0', () => {
    logger.info(`Server running on http://localhost:${config.port}`);
  });
}

main().catch((error) => {
  console.error('Failed to start server', error);
  process.exitCode = 1;
});
