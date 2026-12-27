import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, waitFor } from '@testing-library/react';
import * as authApi from '../api/auth';
import * as devClockApi from '../api/dev-clock';
import { __resetConnectionForTests } from '../api/connection';

/**
 * Issue #950, the other half: rendering first must not lose feature 055. The offset arrives after the first paint, and the app
 * is mounted again once it is known, so every screen that read `new Date()` on the way up is computed again on the simulated day.
 * The dev clock control reloads the page on every change (`layout/DevClockControl.tsx`), so this is the path it takes.
 */
vi.mock('../api/auth');
vi.mock('../api/public', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/public')>()),
  tenantHost: vi.fn(async () => ({ main: true })),
}));
vi.mock('../api/dev-clock');

const RealDate = globalThis.Date;
const DAY = 86_400_000;

document.body.innerHTML = '<div id="root"></div>';
vi.mocked(devClockApi.getClock).mockResolvedValue({ offset_ms: DAY, now: '', today: '' });
vi.mocked(authApi.refresh).mockRejectedValue(new Error('no session'));
const main = await import('../main');

afterEach(async () => {
  // The entry module renders as a side effect, so its root outlives the case. Unmounted here - while the environment still
  // exists - and flushed, so React has no scheduler work left to run against a torn-down `window`.
  await act(async () => { main.root.unmount(); });
  globalThis.Date = RealDate;
  __resetConnectionForTests();
});

describe('main.tsx when the dev clock answers (#950)', () => {
  it('applies the offset after the first paint, and keeps the app mounted', async () => {
    await waitFor(() => expect(Date.now() - RealDate.now()).toBeGreaterThanOrEqual(DAY));
    expect(document.getElementById('root')).not.toBeEmptyDOMElement();
  });
});
