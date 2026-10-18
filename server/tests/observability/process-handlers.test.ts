import { onUncaughtException, onUnhandledRejection, resetCrashStateForTest } from '../../src/shared/log/process';
import { captureLogs, LogCapture } from '../setup/log-capture';

/** 029 US2 (FR-008, R9): an unhandled error is logged once with its frames; a crash exits only after the logs flush. */
describe('process handlers (FR-008, R9)', () => {
  let capture: LogCapture;
  beforeEach(() => {
    capture = captureLogs();
    resetCrashStateForTest();
  });
  afterEach(() => {
    capture.restore();
    jest.useRealTimers();
  });

  it('logs an unhandled rejection once with error fields and stack frames, and keeps running', () => {
    onUnhandledRejection(new RangeError('bad range'));
    const lines = capture.events('process.unhandled_rejection');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 'error', error_class: 'RangeError', error_message: 'bad range' });
    expect(lines[0].stack).toMatch(/^ {4}at /);
  });

  it('logs a rejection with a non-error reason without echoing it', () => {
    onUnhandledRejection('patient Sara');
    expect(capture.events('process.unhandled_rejection')[0]).toMatchObject({ error_class: 'string' });
    expect(capture.text()).not.toContain('Sara');
  });

  it('logs a crash once, then exits with 1 only after the flush', async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    const flush = () => new Promise<void>((resolve) => { release = () => { order.push('flushed'); resolve(); }; });
    const exit = jest.fn(() => { order.push('exit'); }) as unknown as (code: number) => never;
    const done = onUncaughtException(new Error('kaboom'), { flush, exit });
    await Promise.resolve();
    expect(exit).not.toHaveBeenCalled();
    release();
    await done;
    expect(order).toEqual(['flushed', 'exit']);
    expect(exit).toHaveBeenCalledWith(1);
    const lines = capture.events('process.crashed');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 'error', error_class: 'Error', error_message: 'kaboom' });
    expect(lines[0].stack).toMatch(/^ {4}at /);
  });

  it('exits after 2 seconds when the flush never finishes', async () => {
    jest.useFakeTimers();
    const exit = jest.fn() as unknown as (code: number) => never;
    const done = onUncaughtException(new Error('stuck'), { flush: () => new Promise<void>(() => undefined), exit });
    await jest.advanceTimersByTimeAsync(1999);
    expect(exit).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    await done;
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('logs a second crash during the flush but exits once', async () => {
    let release: () => void = () => undefined;
    const flush = () => new Promise<void>((resolve) => { release = resolve; });
    const exit = jest.fn() as unknown as (code: number) => never;
    const first = onUncaughtException(new Error('first'), { flush, exit });
    const second = onUncaughtException(new Error('second'), { flush, exit });
    release();
    await Promise.all([first, second]);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(capture.events('process.crashed')).toHaveLength(2);
  });
});
