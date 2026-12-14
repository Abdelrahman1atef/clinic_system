/**
 * Audit G13: writes docs/api/openapi.json from the routes the server registers (`npm run openapi`), or with `--check` only compares (exit 1 on a
 * difference - `npm run openapi:check`; tests/architecture/openapi.test.ts does the same inside the suite). It loads the app with deterministic
 * test route flags from `.env.test`
 * (the routes) but never listens, connects only as far as importing the app does, and exits when it is done.
 */
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

// Keep generation identical to the route contract test. OpenAPI imports the app but never connects to a database.
dotenv.config({ path: path.resolve(__dirname, '../.env.test'), override: true });
process.env.NODE_ENV = 'test';

const target = path.resolve(__dirname, '../../docs/api/openapi.json');

const main = async (): Promise<number> => {
  // Imported after dotenv so the app's configuration sees the .env values.
  const { default: app } = await import('../src/app');
  const { registeredRoutes } = await import('../tests/setup/routes');
  const { buildOpenApi } = await import('./lib/openapi');
  const text = `${JSON.stringify(buildOpenApi(registeredRoutes(app)), null, 2)}\n`;
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
    if (current === text) {
      console.log('openapi: docs/api/openapi.json is up to date');
      return 0;
    }
    console.error('openapi: docs/api/openapi.json differs from the routes - run `npm run openapi` and commit the result');
    return 1;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
  console.log(`openapi: wrote ${path.relative(process.cwd(), target)} (${Object.keys(JSON.parse(text).paths).length} paths)`);
  return 0;
};

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
