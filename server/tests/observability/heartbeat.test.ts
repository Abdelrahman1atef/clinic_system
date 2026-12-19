import { startHeartbeat, stopHeartbeat } from '../../src/shared/log/heartbeat';
import { captureLogs, LogCapture } from '../setup/log-capture';

/** 029 US6 (FR-024, R16): the heartbeat line that `obs-logs-stopped` watches instead of raw traffic. */
describe('heartbeat (FR-024)', () => {
  let capture: LogCapture;
  beforeEach(() => {
    jest.useFakeTimers();
    capture = captureLogs();
  });
  afterEach(() => {
    stopHeartbeat();
    capture.restore();
    jest.useRealTimers();
  });

  it('writes app.heartbeat, synthetic, every interval', async () => {
    const stop = startHeartbeat({ intervalMs: 60_000, queueCounts: async () => ({ audit: 0, messages: 3 }) });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(capture.events('app.heartbeat')).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(capture.events('app.heartbeat')).toHaveLength(2);
    const [line] = capture.events('app.heartbeat');
    expect(line).toMatchObject({ synthetic: true, level: 'info', queues: { audit: 0, messages: 3 } });
    expect(typeof line.uptime_s).toBe('number');
    stop();
  });

  it('reports the free share of the uploads disk for the obs-disk-low alert (043, audit OPS-01)', async () => {
    startHeartbeat({ intervalMs: 60_000, queueCounts: async () => ({}), diskFreePct: async () => 12.5 });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(capture.events('app.heartbeat')[0]).toMatchObject({ disk_free_pct: 12.5 });
  });

  it('reports disk_free_pct null when the disk cannot be read — never stops the heartbeat', async () => {
    startHeartbeat({ intervalMs: 60_000, queueCounts: async () => ({}), diskFreePct: async () => { throw new Error('ENOENT'); } });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(capture.events('app.heartbeat')[0]).toMatchObject({ disk_free_pct: null });
  });

  it('reports the longest waiting queue for the obs-queue-backlog alert (044, audit OPS-01)', async () => {
    startHeartbeat({
      intervalMs: 60_000,
      queueCounts: async () => ({ audit: { waiting: 3, active: 0, delayed: 0, failed: 0 }, messages: { waiting: 812, active: 1, delayed: 0, failed: 2 } }),
      diskFreePct: async () => 50,
    });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(capture.events('app.heartbeat')[0]).toMatchObject({ queue_waiting_max: 812 });
  });

  it('stops on stopHeartbeat', async () => {
    startHeartbeat({ intervalMs: 60_000, queueCounts: async () => ({}) });
    stopHeartbeat();
    await jest.advanceTimersByTimeAsync(120_000);
    expect(capture.events('app.heartbeat')).toHaveLength(0);
  });

  // 079 (#280): `queues: {}` meant two things at once - no queues registered, and every queue read failed - and
  // `queue_waiting_max: 0` said "nothing waiting" in both. A failed read now says so, and the heartbeat keeps running.
  it('reports a failed queue read as an error, not as an empty queue', async () => {
    let calls = 0;
    startHeartbeat({
      intervalMs: 60_000,
      queueCounts: async () => {
        calls += 1;
        if (calls === 1) throw new Error('queue messages: connection terminated');
        return { messages: { waiting: 4, active: 0, delayed: 0, failed: 0 } };
      },
    });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(capture.events('app.heartbeat')[0]).toMatchObject({
      queues: null,
      queues_error: 'queue messages: connection terminated',
      queue_waiting_max: null,
      level: 'warn',
    });
    // The outage does not stop the heartbeat: the next tick reports the real counts again.
    await jest.advanceTimersByTimeAsync(60_000);
    expect(capture.events('app.heartbeat')[1]).toMatchObject({ queues: { messages: { waiting: 4 } }, queues_error: null, queue_waiting_max: 4 });
  });

  it('keeps `queues: {}` meaning exactly one thing: no queues are registered', async () => {
    startHeartbeat({ intervalMs: 60_000, queueCounts: async () => ({}) });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(capture.events('app.heartbeat')[0]).toMatchObject({ queues: {}, queues_error: null, queue_waiting_max: 0 });
  });
});
