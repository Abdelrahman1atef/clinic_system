import fs from 'fs';
import http from 'http';
import path from 'path';
import { spawn } from 'child_process';
import type { AddressInfo } from 'net';

// js-yaml ships with Jest; `tests/architecture/alert-rules.test.ts` reads YAML the same way.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const yaml = require('js-yaml') as { load: (text: string) => unknown };

/**
 * #1117: whether the hosted API's container is healthy, which is not whether the clinic is ready.
 *
 * Ready means a write is accepted (#1098), so a recovered installation answers 503 until a person activates it. Its container serves reads the whole time, and
 * `compose.autoheal.yaml` restarts a container whose check fails: that would take the reads away, cure nothing, and start again. These cases run the command
 * compose runs, unmodified but for the port, against a server that answers what it is told to.
 */
const compose = yaml.load(fs.readFileSync(path.join(__dirname, '../../../deploy/compose.yaml'), 'utf8')) as {
  services: { api: { healthcheck: { test: string[] } } };
};
const [kind, command, flag, script] = compose.services.api.healthcheck.test;

const check = async (status: number, body: string): Promise<number | null> => {
  const server = http.createServer((_req, res) => res.writeHead(status, { 'content-type': 'application/json' }).end(body));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    return await new Promise((resolve) => spawn(process.execPath, [flag, script.replace('localhost:5000', address)], { stdio: 'ignore' }).on('exit', resolve));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
};
const notReady = (...failing: string[]): string => JSON.stringify({ status: 'error', error: { status: 'not_ready', failing } });

describe('the health check of the hosted API container', () => {
  it('is a node command on the readiness address', () => {
    expect([kind, command, flag]).toEqual(['CMD', 'node', '-e']);
    expect(script).toContain('http://localhost:5000/health/ready');
    // Compose would read a dollar sign as a variable of its own.
    expect(script).not.toContain('$');
  });

  it.each([
    ['passes for a ready clinic', 200, '{"status":"success"}', 0],
    ['passes for a recovered installation that is waiting to be activated', 503, notReady('installation_state'), 0],
    ['fails for a dependency that is down', 503, notReady('storage'), 1],
    ['fails for a dependency that is down on a recovered installation', 503, notReady('database', 'installation_state'), 1],
    ['fails for a refusal that names nothing', 503, notReady(), 1],
    ['fails for an answer that is not the API\'s', 503, 'Service Unavailable', 1],
    ['fails for a server error that carries the same item', 500, notReady('installation_state'), 1],
  ])('%s', async (_what, status, body, code) => {
    expect(await check(status, body)).toBe(code);
  });
});
