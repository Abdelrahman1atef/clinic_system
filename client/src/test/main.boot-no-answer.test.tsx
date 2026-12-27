import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import * as authApi from '../api/auth';
import * as devClockApi from '../api/dev-clock';
import { __resetConnectionForTests } from '../api/connection';

/**
 * Issue #950, at the level the defect lived: the real entry module, loaded the way the browser loads it.
 *
 * The dev clock used to be awaited before `createRoot().render()`, so an API that accepted the connection and never answered
 * (a proxy in front of a stopped server) left `#root` empty for ever - no error, no "Loading..." fallback either, because that
 * fallback is inside the render that never happened. This case fails on that version of `main.tsx` and passes on this one.
 *
 * The app is loaded once per file (the module renders as a side effect of being imported), so the second boot case - the offset
 * arriving - lives in `main.dev-clock-offset.test.tsx`.
 */
vi.mock('../api/auth');
vi.mock('../api/public', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/public')>()),
  tenantHost: vi.fn(async () => ({ main: true })),
}));
vi.mock('../api/dev-clock');

const RealDate = globalThis.Date;

document.body.innerHTML = '<div id="root"></div>';
// Nobody answers: not a rejection, a promise that never settles - what a hung proxy looks like to the client.
vi.mocked(devClockApi.getClock).mockImplementation(() => new Promise<never>(() => undefined));
vi.mocked(authApi.refresh).mockRejectedValue(new Error('no session'));
const main = await import('../main');

afterEach(async () => {
  // The entry module renders as a side effect, so its root outlives the case. Unmounted here - while the environment still
  // exists - and flushed, so React has no scheduler work left to run against a torn-down `window`.
  await act(async () => { main.root.unmount(); });
  globalThis.Date = RealDate;
  __resetConnectionForTests();
});

describe('main.tsx when the API never answers (#950)', () => {
  it('paints the app while the dev clock is still waiting', async () => {
    await waitFor(() => expect(document.getElementById('root')).not.toBeEmptyDOMElement());
    // Not the crash screen: something rendered, and it is the app, not a boundary catching a boot failure.
    expect(screen.queryByText(/something went wrong/i)).toBeNull();
  });

  it('does not apply a dev clock offset, and leaves real time in place', () => {
    expect(globalThis.Date).toBe(RealDate);
  });
});
