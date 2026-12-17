import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import { configureApp } from './core/config/app.setup.js';
import type { Env } from './core/config/env.validation.js';
import { setupSwagger } from './core/config/swagger.setup.js';
import { ObserveInstrument } from './core/config/observe.js';

async function bootstrap() {
  if (process.env.APP_ROLE === 'worker') {
    throw new Error(
      'APP_ROLE=worker is for `node dist/worker.js`, not the API',
    );
  }
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });
  configureApp(app);

  const config = app.get<ConfigService<Env, true>>(ConfigService);
  if (config.get('SWAGGER_ENABLED', { infer: true })) setupSwagger(app);

  await app.listen(config.get('PORT', { infer: true }));
}
await bootstrap();
