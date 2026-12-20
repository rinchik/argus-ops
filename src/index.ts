import { createApp } from './app.js';

/**
 * Process entry point.
 *
 * Owns signal handling and the exit path; everything else lives in app.ts
 * so it stays testable without spawning processes.
 */

async function main(): Promise<void> {
  const app = await createApp();
  let stopping = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    app.logger.info({ signal }, 'received shutdown signal');
    try {
      await app.stop();
      process.exit(0);
    } catch (err) {
      app.logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        'shutdown failed',
      );
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('uncaughtException', (err) => {
    app.logger.fatal({ err: err.message, stack: err.stack }, 'uncaught exception');
    void shutdown('uncaughtException').finally(() => process.exit(1));
  });
  process.on('unhandledRejection', (reason) => {
    app.logger.fatal(
      { err: reason instanceof Error ? reason.message : String(reason) },
      'unhandled rejection',
    );
  });

  await app.start();
  app.logger.info({}, 'argus ops started');
}

main().catch((err: unknown) => {
  // Startup failure (e.g. invalid configuration): fail fast and loud.
  process.stderr.write(
    `argus ops failed to start: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
