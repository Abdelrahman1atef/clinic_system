import { LOG_EVENTS, logEvent, LogEventName } from '../../src/shared/log/events';
import { LOG_LEVELS } from '../../src/config/env';
import { captureLogs, LogCapture } from '../setup/log-capture';

/** 029 US2 (FR-005, contracts/events.md): the event catalogue and `logEvent`. */
describe('event catalogue (FR-005)', () => {
  let capture: LogCapture;
  beforeEach(() => {
    capture = captureLogs();
  });
  afterEach(() => capture.restore());

  it('gives every entry a dotted name, a level, its fields and a description', () => {
    const names = Object.keys(LOG_EVENTS);
    expect(names.length).toBeGreaterThanOrEqual(29);
    for (const [name, entry] of Object.entries(LOG_EVENTS)) {
      expect(name).toMatch(/^[a-z_]+(\.[a-z_]+){1,2}$/);
      expect(LOG_LEVELS).toContain(entry.level);
      expect(Array.isArray(entry.fields)).toBe(true);
      expect(entry.description.length).toBeGreaterThan(5);
    }
  });

  it('writes the event name, its fields and the default level; the message is the catalogue description', () => {
    logEvent('rate_limit.hit', { bucket: 'signin', ip: '203.0.113.7' });
    const [line] = capture.lines();
    expect(line).toMatchObject({ event: 'rate_limit.hit', level: 'warn', bucket: 'signin', ip: '203.0.113.7', message: LOG_EVENTS['rate_limit.hit'].description });
  });

  it('takes a raised or lowered level from the call', () => {
    logEvent('job.failed', { queue: 'audit', job_name: 'write', job_id: '1', attempt: 1, ms: 3, will_retry: true }, 'warn');
    expect(capture.lines()[0].level).toBe('warn');
  });

  it('marks heartbeat and drill lines synthetic', () => {
    logEvent('app.heartbeat', { uptime_s: 60, queues: {}, queues_error: null, disk_free_pct: null, queue_waiting_max: 0 });
    logEvent('drill.error', { requested_by: 'script' });
    expect(capture.lines().map((line) => line.synthetic)).toEqual([true, true]);
  });

  it('refuses an unknown name outside production', () => {
    expect(() => logEvent('no.such_event' as LogEventName, {} as never)).toThrow(/no\.such_event/);
  });

  it('refuses a call missing a required field under test', () => {
    expect(() => logEvent('rate_limit.hit', { bucket: 'signin' } as never)).toThrow(/ip/);
  });
});
