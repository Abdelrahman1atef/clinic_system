import Transport from 'winston-transport';
import { logger } from '../../src/config/logger';

const MESSAGE = Symbol.for('message');

/** Receives every line the real logger writes — after redaction, the size cap and the output format. */
class CaptureTransport extends Transport {
  raw: string[] = [];
  log(info: Record<string | symbol, unknown>, callback: () => void) {
    this.raw.push(String(info[MESSAGE]));
    callback();
  }
}

export interface LogCapture {
  /** The serialised lines exactly as the console would print them. */
  raw: string[];
  /** Each line parsed back from JSON (the test logger writes `LOG_FORMAT=json`, the default outside development). */
  lines: () => Record<string, unknown>[];
  /** Lines carrying `event` = `name`. */
  events: (name: string) => Record<string, unknown>[];
  /** Everything written so far, as one string — for "never contains" assertions. */
  text: () => string;
  restore: () => void;
}

/**
 * 029 (T005): attaches an in-memory transport to the real logger and lifts the test silence for the duration; the
 * console transport stays quiet so the suite's own output is not flooded. Call `restore()` in `afterEach`.
 */
export const captureLogs = (level: string = 'debug'): LogCapture => {
  const capture = new CaptureTransport();
  const saved = { level: logger.level, silent: logger.silent, transports: logger.transports.map((t) => [t, t.silent] as const) };
  for (const transport of logger.transports) transport.silent = true;
  logger.silent = false;
  logger.level = level;
  logger.add(capture);
  const lines = () => capture.raw.map((line) => JSON.parse(line) as Record<string, unknown>);
  return {
    raw: capture.raw,
    lines,
    events: (name) => lines().filter((line) => line.event === name),
    text: () => capture.raw.join('\n'),
    restore: () => {
      logger.remove(capture);
      logger.level = saved.level;
      logger.silent = saved.silent;
      for (const [transport, silent] of saved.transports) transport.silent = silent;
    },
  };
};
