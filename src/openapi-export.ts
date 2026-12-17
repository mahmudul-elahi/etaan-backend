import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';

/**
 * Writes the OpenAPI document to a file without serving requests:
 * `npm run build && npm run openapi:export [-- out.json]` (default `openapi.json`).
 * The dashboards generate their API types from it; CI publishes it as an artifact.
 * Needs the same settings as the API (.env), because the modules are built.
 */
async function exportOpenApi() {
  // No queue workers in this short-lived process.
  process.env.APP_ROLE = 'api';
  const [{ AppModule }, { configureApp }, { createOpenApiDocument }] =
    await Promise.all([
      import('./app.module.js'),
      import('./core/config/app.setup.js'),
      import('./core/config/swagger.setup.js'),
    ]);
  const app = configureApp(
    await NestFactory.create(AppModule, { logger: ['error', 'warn'] }),
  );
  await app.init();
  const document = createOpenApiDocument(app);
  const out = resolve(process.argv[2] ?? 'openapi.json');
  await writeFile(out, `${JSON.stringify(document, null, 2)}\n`);
  await app.close();
  console.log(`${Object.keys(document.paths).length} paths written to ${out}`);
}
await exportOpenApi();
