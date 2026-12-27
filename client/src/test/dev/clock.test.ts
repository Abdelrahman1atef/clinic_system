import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as devClockApi from '../../api/dev-clock';
import { ApiError } from '../../api/client';
import { __resetConnectionForTests, getConnectionSnapshot } from '../../api/connection';
import { clientClockOffset, installClientClock, installDevClock } from '../../dev/clock';

vi.mock('../../api/dev-clock');

const RealDate = globalThis.Date;
const DAY = 86_400_000;

afterEach(() => {
  installClientClock(0);
  __resetConnectionForTests();
  vi.resetAllMocks();
});

describe('dev clock (client, development only)', () => {
  it('installs the offset the API answers', async () => {
    vi.mocked(devClockApi.getClock).mockResolvedValue({ offset_ms: 3 * DAY, now: '', today: '' });
    expect(await installDevClock()).toBe(3 * DAY);
    expect(clientClockOffset()).toBe(3 * DAY);
    // #727: the real clock is read first. Read second, it can already be a millisecond on, and the difference comes out short.
    const real = RealDate.now();
    expect(Date.now() - real).toBeGreaterThanOrEqual(3 * DAY);
    expect(new Date(0).getTime()).toBe(0);
    expect(new Date() instanceof Date).toBe(true);
  });

  it('does nothing when the API refuses (404): the service is up, it just has no dev clock', async () => {
    vi.mocked(devClockApi.getClock).mockRejectedValue(new ApiError(404, 'no dev clock'));
    expect(await installDevClock()).toBe(0);
    expect(globalThis.Date).toBe(RealDate);
    expect(getConnectionSnapshot().service).toBe('ok');
  });

  // Issue #950: a proxy to a stopped API accepts the connection and then never answers. The request used to hang forever, and
  // because `main.tsx` rendered inside its `.then`, the page stayed blank with no error and no fallback. The probe now gives up.
  it('gives up on an API that never answers, and records that the service did not answer', async () => {
    let aborted = false;
    vi.mocked(devClockApi.getClock).mockImplementation(
      (signal) =>
        new Promise<never>((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            aborted = true;
            // What the API client's interceptor makes of an abandoned request: no response, status 0.
            reject(new ApiError(0, 'Cannot reach the server. Check your connection.'));
          });
        })
    );
    const started = Date.now();
    expect(await installDevClock({ timeoutMs: 25 })).toBe(0);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(aborted).toBe(true);
    expect(clientClockOffset()).toBe(0);
    expect(globalThis.Date).toBe(RealDate);
    expect(getConnectionSnapshot().service).toBe('restarting');
  });

  it('records a service that answered 503 as not answering - the state a retried read ends in', async () => {
    vi.mocked(devClockApi.getClock).mockRejectedValue(new ApiError(503, 'The service is temporarily unavailable.'));
    expect(await installDevClock()).toBe(0);
    expect(getConnectionSnapshot().service).toBe('restarting');
  });

  it('offset 0 restores the real constructor', () => {
    installClientClock(DAY);
    expect(globalThis.Date).not.toBe(RealDate);
    installClientClock(0);
    expect(globalThis.Date).toBe(RealDate);
  });

  it('main.tsx imports ./dev/clock only inside an import.meta.env.DEV branch, and renders before it awaits', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../../main.tsx'), 'utf8');
    expect(source).not.toMatch(/^import .*dev\/clock/m);
    expect(source).toMatch(/import\.meta\.env\.DEV\s*\?\s*import\('\.\/dev\/clock'\)/);
    // Issue #950: the render is not inside the clock's `.then` any more - the first paint is its own call, above it.
    // The statement, not the words: the comment above that line says `render()` used to sit inside `clockReady.then(...)`,
    // so searching for the bare text measured the prose and never the code (#954, #957).
    const renderCall = source.indexOf('render(0);');
    expect(renderCall).toBeGreaterThan(-1);
    expect(source.indexOf('void clockReady.then')).toBeGreaterThan(renderCall);
  });

  it('TopHeader loads DevClockControl only behind import.meta.env.DEV', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../../layout/TopHeader.tsx'), 'utf8');
    expect(source).not.toMatch(/^import .*DevClockControl/m);
    expect(source).toMatch(/import\.meta\.env\.DEV\s*\?\s*lazy\(\(\) => import\('\.\/DevClockControl'\)\)/);
  });
});
