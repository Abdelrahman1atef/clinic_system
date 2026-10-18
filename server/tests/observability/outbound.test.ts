import { timedCall } from '../../src/shared/log/outbound';
import { captureLogs, LogCapture } from '../setup/log-capture';

/** 029 US3 (R12, FR-010): one line per outbound call — target, operation, outcome, duration, never content. */
describe('timedCall (R12, FR-010)', () => {
  let capture: LogCapture;
  beforeEach(() => {
    capture = captureLogs();
  });
  afterEach(() => capture.restore());

  it('logs outcome ok with a duration on success', async () => {
    const result = await timedCall('sms_gateway', 'send', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return 'done';
    });
    expect(result).toBe('done');
    const [line] = capture.events('outbound.call');
    expect(line).toMatchObject({ level: 'info', target: 'sms_gateway', operation: 'send', outcome: 'ok' });
    expect(typeof line.ms).toBe('number');
  });

  it('logs outcome error and rethrows, with error fields — no url query, body, recipient or key', async () => {
    const err = Object.assign(new Error('Request failed with status code 500'), {
      isAxiosError: true,
      config: { method: 'post', url: 'https://whatsapp.example.com/send?token=SECRET&to=0501234567' },
      response: { status: 500 },
    });
    await expect(timedCall('whatsapp', 'send', async () => { throw err; })).rejects.toBe(err);
    const [line] = capture.events('outbound.call');
    expect(line).toMatchObject({ level: 'warn', target: 'whatsapp', operation: 'send', outcome: 'error', status: 500 });
    const text = JSON.stringify(line);
    for (const leak of ['SECRET', '0501234567', '/send', 'body']) expect(text).not.toContain(leak);
  });

  it('classifies an abort / timeout error as outcome timeout', async () => {
    const timeout = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
    await expect(timedCall('s3', 'get', async () => { throw timeout; })).rejects.toBe(timeout);
    expect(capture.events('outbound.call')[0]).toMatchObject({ outcome: 'timeout', target: 's3', operation: 'get' });
  });

  it('logs storage reads at debug level on success', async () => {
    await timedCall('s3', 'get', async () => 'ok', { level: 'debug' });
    expect(capture.events('outbound.call')[0]).toMatchObject({ level: 'debug' });
  });
});
