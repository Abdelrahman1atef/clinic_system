import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as devClockApi from '../../api/dev-clock';
import { clientClockOffset, installClientClock, installDevClock } from '../../dev/clock';

vi.mock('../../api/dev-clock');

const RealDate = globalThis.Date;
const DAY = 86_400_000;

afterEach(() => {
  installClientClock(0);
  vi.resetAllMocks();
});

describe('dev clock (client, development only)', () => {
  it('installs the offset the API answers', async () => {
    vi.mocked(devClockApi.getClock).mockResolvedValue({ offset_ms: 3 * DAY, now: '', today: '' });
    expect(await installDevClock()).toBe(3 * DAY);
    expect(clientClockOffset()).toBe(3 * DAY);
    expect(Date.now() - RealDate.now()).toBeGreaterThanOrEqual(3 * DAY);
    expect(new Date(0).getTime()).toBe(0);
    expect(new Date() instanceof Date).toBe(true);
  });

  it('does nothing when the API refuses (404 / offline)', async () => {
    vi.mocked(devClockApi.getClock).mockRejectedValue(new Error('404'));
    expect(await installDevClock()).toBe(0);
    expect(globalThis.Date).toBe(RealDate);
  });

  it('offset 0 restores the real constructor', () => {
    installClientClock(DAY);
    expect(globalThis.Date).not.toBe(RealDate);
    installClientClock(0);
    expect(globalThis.Date).toBe(RealDate);
  });

  it('main.tsx imports ./dev/clock only inside an import.meta.env.DEV branch', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../../main.tsx'), 'utf8');
    expect(source).not.toMatch(/^import .*dev\/clock/m);
    expect(source).toMatch(/import\.meta\.env\.DEV\s*\?\s*import\('\.\/dev\/clock'\)/);
  });

  it('TopHeader loads DevClockControl only behind import.meta.env.DEV', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../../layout/TopHeader.tsx'), 'utf8');
    expect(source).not.toMatch(/^import .*DevClockControl/m);
    expect(source).toMatch(/import\.meta\.env\.DEV\s*\?\s*lazy\(\(\) => import\('\.\/DevClockControl'\)\)/);
  });
});
