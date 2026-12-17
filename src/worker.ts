import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ObserveInstrument } from './core/config/observe.js';

/**
 * The background worker: queue processors (mail, video processing) without the HTTP server.
 * Run it beside API processes started with APP_ROLE=api; start as many as the queues need.
 */
async function bootstrap() {
  // Set before the app module loads, so the config and the conditional WorkersModule see it.
  process.env.APP_ROLE = 'worker';
  const { AppModule } = await import('./app.module.js');
  const app = await NestFactory.createApplicationContext(AppModule, {
    instrument: ObserveInstrument,
  });
  // Lets running jobs finish and queues close on SIGTERM (deploys).
  app.enableShutdownHooks();
  new Logger('Worker').log('Queue workers running');
}
await bootstrap();
