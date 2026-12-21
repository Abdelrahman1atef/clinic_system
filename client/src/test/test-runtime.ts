import axios, { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';

/**
 * jsdom 31 provides `matchMedia` where 26 did not, and the client was written and tested against a browser that has none: `useMediaQuery` returns its
 * fallback, which is what every page test here expects. With the API present, jsdom answers `matches: false` to every query, so a component that asks
 * for a wide viewport renders its narrow variant as well - `Encounter` then shows two "Not invoiced" badges and the case that names one of them fails.
 * Removed once, here, so the suite describes the browser it described before; a test that wants a media query stubs its own.
 */
// Guarded, because a few suites here run in the node environment (`@vitest-environment node`, the PDF report among them) where there is no window at all -
// and an unguarded line at the top of a setup file that loads in both is a `ReferenceError: window is not defined` in exactly those files.
if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'matchMedia', { value: undefined, writable: true, configurable: true });
}

/**
 * Fail fast when a client test reaches a real API adapter without an explicit
 * mock. The production retry policy turns an unmocked jsdom XHR into up to 30
 * seconds of retries per read, and jsdom emits a NetworkError for every try.
 * A non-retryable synthetic response makes the missing endpoint visible in
 * that test's assertion output and avoids retaining retry timers.
 */
const unmockedRequests: string[] = [];
const emptyPage = { items: [], total: 0, skip: 0, take: 20 };
const defaultFixture = (method: string, target: string): { data: unknown; status?: number } | undefined => {
  if (method !== 'GET') return undefined;
  // Shared shell/development reads that every mounted page may request. These
  // are explicit test fixtures; every other unmocked URL still fails the test.
  if (/\/dev\/quick-login\/users$/.test(target)) return { data: [] };
  if (/\/dev\/clock$/.test(target)) return { data: { message: 'Development clock is not enabled in this fixture' }, status: 404 };
  if (/\/auth\/memberships$/.test(target)) return { data: [] };
  if (/\/users\/me\/alerts$/.test(target)) return { data: { count: 0, items: [] } };
  if (/\/notifications$/.test(target)) return { data: { items: [], total: 0, skip: 0, take: 10, unread_count: 0 } };
  if (/\/organizations\/[^/]+\/logo$/.test(target)) return { data: null, status: 404 };
  if (/\/billing\/to-collect$/.test(target)) return { data: { ...emptyPage, currency: 'SAR', latest: null, count: 0 } };
  if (/\/patients\/[^/]+\/treatment-plans$/.test(target)) return { data: { ...emptyPage, page: 1, limit: 20 } };
  if (/\/patients\/[^/]+\/coverages$/.test(target)) return { data: { items: [] } };
  if (/\/appointments\/visit-category$/.test(target)) return { data: { category: 'new_consultation', anchor: null, follow_ups_since: 0, last_follow_up_date: null, window_days: 14 } };
  if (/\/encounters$/.test(target)) return { data: emptyPage };
  if (/\/patients\/[^/]+\/microbiology-samples$/.test(target)) return { data: [] };
  if (/\/api\/public\/tenant-host$/.test(target)) return { data: { main: true } };
  // 079 (#358): the sign-in screen asks what the installation is before it offers a trial. A hosted answer, so a page test sees the screen a clinic on the
  // platform sees; a test that needs a clinic's own machine mocks it itself.
  if (/\/auth\/installation$/.test(target)) return { data: { profile: 'hosted', trial: true, signup: true } };
  return undefined;
};
axios.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
  const method = (config.method ?? 'get').toUpperCase();
  const target = `${config.baseURL ?? ''}${config.url ?? ''}`;
  const fixture = defaultFixture(method, target);
  if (fixture) {
    const response = {
      data: fixture.data,
      status: fixture.status ?? 200,
      statusText: fixture.status === 404 ? 'Not Found' : 'OK',
      headers: new AxiosHeaders(),
      config,
    };
    if (response.status >= 400) throw new AxiosError('Optional shared test fixture returned not found', 'ERR_BAD_REQUEST', config, undefined, response);
    return response;
  }
  const message = `Unmocked client API request in test: ${method} ${target}`;
  unmockedRequests.push(message);
  throw new AxiosError(message, 'ERR_TEST_UNMOCKED_REQUEST', config, undefined, {
    data: { status: 'error', message },
    status: 418,
    statusText: 'Unmocked test request',
    headers: new AxiosHeaders(),
    config,
  });
};

export const assertNoUnmockedRequests = (): void => {
  const requests = unmockedRequests.splice(0);
  if (requests.length) throw new Error(requests.join('\n'));
};

/** Vitest workers reuse a process; do not leave native BroadcastChannels open between files. */
const channelsByName = new Map<string, Set<TestBroadcastChannel>>();
const allTestChannels = new Set<TestBroadcastChannel>();

class TestBroadcastChannel extends EventTarget implements BroadcastChannel {
  readonly name: string;
  onmessage: ((this: BroadcastChannel, ev: MessageEvent) => unknown) | null = null;
  onmessageerror: ((this: BroadcastChannel, ev: MessageEvent) => unknown) | null = null;
  private closed = false;

  constructor(name: string) {
    super();
    this.name = name;
    const channels = channelsByName.get(name) ?? new Set<TestBroadcastChannel>();
    channels.add(this);
    channelsByName.set(name, channels);
    allTestChannels.add(this);
  }

  postMessage(message: unknown): void {
    if (this.closed) throw new DOMException('BroadcastChannel is closed', 'InvalidStateError');
    const clone = structuredClone(message);
    for (const target of channelsByName.get(this.name) ?? []) {
      if (target === this || target.closed) continue;
      queueMicrotask(() => {
        if (target.closed) return;
        const event = new MessageEvent('message', { data: structuredClone(clone) });
        target.dispatchEvent(event);
        target.onmessage?.call(target, event);
      });
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    channelsByName.get(this.name)?.delete(this);
    allTestChannels.delete(this);
    this.onmessage = null;
    this.onmessageerror = null;
  }
}

Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, value: TestBroadcastChannel });

export const closeTestBroadcastChannels = (): void => {
  for (const channel of [...allTestChannels]) channel.close();
  channelsByName.clear();
};
