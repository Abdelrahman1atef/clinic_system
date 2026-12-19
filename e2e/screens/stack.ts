// 033 (MVP v1.28 G31; T015): the capture stack — a throwaway world built only from the fictional demo clinic, so no real
// data can ever reach a screenshot. Its own database (clinic_system_capture) and Redis DB 5 (never the dev data, the
// test suite's clinic_system_test, or another session's DB), the API from source on 5056 with every message channel on
// `log` and the privileged second factor off (local only), and client/dist served on 5196 with /api proxied (same
// origin, so the session cookie works as behind Caddy). DEMO_PASSWORD comes from the environment and is never printed.
//
// Playwright's globalSetup: returns the teardown. Needs docker compose (postgres:16 as `clinic_postgres`, redis:7) and a
// built client (`npm run build -w client`).
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));

const repo = path.resolve(here, '../..');
const server = path.join(repo, 'server');
const clientDist = path.join(repo, 'client', 'dist');
const out = path.join(here, 'out');

export const API_PORT = 5056;
export const APP_PORT = 5196;
const DATABASE = 'clinic_system_capture';
const REDIS_DB = '5';

const loadEnv = (): NodeJS.ProcessEnv => {
  const require = createRequire(path.join(server, 'package.json'));
  const dotenv = require('dotenv') as typeof import('dotenv');
  const parsed = dotenv.parse(fs.readFileSync(path.join(server, '.env.test')));
  const url = new URL(parsed.DATABASE_URL);
  url.pathname = `/${DATABASE}`;
  return {
    ...process.env,
    ...parsed,
    NODE_ENV: 'test',
    DATABASE_URL: url.toString(),
    DATABASE_BYPASS_URL: url.toString(),
    DATABASE_MIGRATION_URL: url.toString(),
    REDIS_DB,
    PORT: String(API_PORT),
    CLIENT_URL: `http://localhost:${APP_PORT}`,
    CORS_ORIGINS: `http://localhost:${APP_PORT}`,
    MFA_ENFORCE_PRIVILEGED: 'false',
    WHATSAPP_PROVIDER: 'log',
    SMS_PROVIDER: 'log',
    EMAIL_PROVIDER: 'log',
    DEV_QUICK_LOGIN: 'false',
  };
};

const tsx = (env: NodeJS.ProcessEnv, args: string[], capture = false): string =>
  execFileSync(process.execPath, [path.join(server, 'node_modules', 'tsx', 'dist', 'cli.mjs'), ...args], {
    cwd: server,
    env,
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    maxBuffer: 16 * 1024 * 1024,
  })?.toString() ?? '';

const waitFor = async (url: string, timeoutMs: number) => {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const ok = await new Promise<boolean>((resolve) => {
      http.get(url, (res) => resolve((res.statusCode ?? 500) < 500)).on('error', () => resolve(false));
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`capture stack: ${url} did not answer within ${timeoutMs / 1000}s`);
};

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain' };

/** client/dist with the SPA fallback; /api and /health go to the capture API. */
const serveClient = () =>
  http
    .createServer((req, res) => {
      const url = req.url ?? '/';
      if (url.startsWith('/api/') || url.startsWith('/health')) {
        const upstream = http.request({ host: 'localhost', port: API_PORT, path: url, method: req.method, headers: { ...req.headers, host: `localhost:${APP_PORT}` } }, (up) => {
          res.writeHead(up.statusCode ?? 502, up.headers);
          up.pipe(res);
        });
        upstream.on('error', () => {
          res.writeHead(502);
          res.end();
        });
        req.pipe(upstream);
        return;
      }
      let file = path.resolve(clientDist, `.${decodeURIComponent(url.split('?')[0])}`);
      if (!file.startsWith(clientDist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(clientDist, 'index.html');
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    })
    .listen(APP_PORT);

export default async function globalSetup() {
  if (!process.env.DEMO_PASSWORD) throw new Error('capture stack: set DEMO_PASSWORD (a strong password for the demo staff; it is never printed)');
  if (!fs.existsSync(path.join(clientDist, 'index.html'))) throw new Error('capture stack: build the clinic app first — npm run build -w client');
  fs.mkdirSync(out, { recursive: true });
  const env = loadEnv();

  // A fresh world every run: the demo staff take this run's DEMO_PASSWORD (a `--reset` keeps the staff of an earlier
  // run, and their password with them), and nothing from a previous capture can leak into the pictures.
  const psql = (sql: string) => execFileSync('docker', ['exec', 'clinic_postgres', 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', sql], { stdio: 'ignore' });
  psql(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
  psql(`CREATE DATABASE ${DATABASE}`);
  execFileSync('docker', ['exec', 'clinic_redis', 'redis-cli', '-n', REDIS_DB, 'FLUSHDB'], { stdio: 'ignore' });
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['prisma', 'migrate', 'deploy'], { cwd: server, env, stdio: 'inherit', shell: process.platform === 'win32' });

  // The API first: its start-up syncs the permission catalogue and the registry the demo clinic builds on.
  const api: ChildProcess = spawn(process.execPath, [path.join(server, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'src/server.ts'], { cwd: server, env, stdio: 'inherit' });
  await waitFor(`http://localhost:${API_PORT}/health`, 90_000);

  const line = tsx(env, ['src/cli/demo-clinic.ts', '--size', 'small', '--showcase', '--json'], true).trim().split('\n').filter((l) => l.startsWith('{')).pop();
  if (!line) throw new Error('capture stack: demo-clinic printed no showcase JSON');
  fs.writeFileSync(path.join(out, 'showcase.json'), `${line}\n`);

  const app = serveClient();
  await waitFor(`http://localhost:${APP_PORT}/`, 10_000);

  return async () => {
    app.close();
    api.kill();
  };
}
