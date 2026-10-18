import { env } from '../../src/config/env';
import { runDrill, waitForReference, LogDrillRefusal } from '../../src/cli/log-drill';
import { captureLogs, LogCapture } from '../setup/log-capture';

/** 029 (FR-027): the drill script — writes locally outside production, refuses in production without a token. */
describe('log drill CLI (FR-027)', () => {
  let capture: LogCapture;
  const settings = env as { APP_ENV: string; LOG_DRILL_TOKEN: string | undefined };
  const original = { appEnv: settings.APP_ENV, token: settings.LOG_DRILL_TOKEN };

  beforeEach(() => {
    capture = captureLogs();
  });
  afterEach(() => {
    settings.APP_ENV = original.appEnv;
    settings.LOG_DRILL_TOKEN = original.token;
    capture.restore();
  });

  it('writes the line locally outside production and returns its reference', async () => {
    settings.APP_ENV = 'development';
    settings.LOG_DRILL_TOKEN = undefined;
    const reference = await runDrill('http://localhost:5000');
    expect(reference).toMatch(/^[0-9A-Z]{8}$/);
    const [line] = capture.events('drill.error');
    expect(line).toMatchObject({ synthetic: true, requested_by: 'script', reference });
  });

  it('refuses in production without a token', async () => {
    settings.APP_ENV = 'production';
    settings.LOG_DRILL_TOKEN = undefined;
    await expect(runDrill('https://app.example.com')).rejects.toBeInstanceOf(LogDrillRefusal);
  });

  it('calls the platform route when a token is set', async () => {
    settings.LOG_DRILL_TOKEN = 'op-token';
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ data: { reference: 'ABCDEFGH' } }),
    } as Response);
    const reference = await runDrill('http://localhost:5000');
    expect(reference).toBe('ABCDEFGH');
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:5000/api/v1/platform/health/log-drill', expect.objectContaining({ method: 'POST' }));
    fetchMock.mockRestore();
  });

  it('refuses when the platform route answers with an error status', async () => {
    settings.LOG_DRILL_TOKEN = 'op-token';
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 403, json: async () => ({}) } as Response);
    await expect(runDrill('http://localhost:5000')).rejects.toBeInstanceOf(LogDrillRefusal);
    fetchMock.mockRestore();
  });

  it('waitForReference finds a result and resolves with elapsed seconds', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ data: { result: [{}] } }) } as Response);
    const seconds = await waitForReference('http://localhost:3100', 'ABCDEFGH', { intervalMs: 1 });
    expect(typeof seconds).toBe('number');
    fetchMock.mockRestore();
  });

  it('waitForReference times out when nothing is found', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ data: { result: [] } }) } as Response);
    await expect(waitForReference('http://localhost:3100', 'ABCDEFGH', { intervalMs: 1, timeoutMs: 5 })).rejects.toBeInstanceOf(LogDrillRefusal);
    fetchMock.mockRestore();
  });
});
