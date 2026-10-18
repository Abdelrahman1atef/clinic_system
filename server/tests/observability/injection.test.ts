import { logger } from '../../src/config/logger';
import { captureLogs, LogCapture } from '../setup/log-capture';

/** 029 US4 (FR-014, contracts/log-line.md rule 1): a value cannot forge a second log line. */
describe('log injection (FR-014)', () => {
  let capture: LogCapture;
  beforeEach(() => {
    capture = captureLogs();
  });
  afterEach(() => capture.restore());

  it('keeps a newline and fake JSON inside one escaped field, on one line', () => {
    const hostile = 'ok\n{"level":"error","message":"forged"}';
    logger.info('User field', { comment: hostile });
    expect(capture.raw).toHaveLength(1);
    const [line] = capture.lines();
    expect(line.comment).toBe(hostile);
    expect(JSON.parse(capture.raw[0]).message).toBe('User field');
  });

  it('keeps control characters escaped inside one field', () => {
    logger.info('Control chars', { comment: 'a\tb\u0007c' });
    expect(capture.raw).toHaveLength(1);
    expect(() => JSON.parse(capture.raw[0])).not.toThrow();
  });
});
