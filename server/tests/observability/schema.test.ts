import { logger } from '../../src/config/logger';
import { env } from '../../src/config/env';
import { runWithContext } from '../../src/shared/request-context';
import { captureLogs, LogCapture } from '../setup/log-capture';

/** 029 US2 (FR-002, contracts/log-line.md): the fields every line carries, and the size limits. */
describe('log line schema (FR-002)', () => {
  let capture: LogCapture;
  beforeEach(() => {
    capture = captureLogs();
  });
  afterEach(() => capture.restore());

  it('writes one JSON object with timestamp, level, message, service, env and version', () => {
    logger.info('Schema check');
    expect(capture.raw).toHaveLength(1);
    expect(capture.raw[0]).not.toContain('\n');
    const [line] = capture.lines();
    expect(line.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(line).toMatchObject({ level: 'info', message: 'Schema check', service: env.SERVICE_NAME, env: env.APP_ENV, version: env.APP_VERSION });
  });

  it('adds the reference, user and clinic inside a request context', () => {
    runWithContext({ requestId: '7K2M9Q4X', userId: 'u-1', organizationId: 'o-1' }, () => logger.info('In a request'));
    expect(capture.lines()[0]).toMatchObject({ reference: '7K2M9Q4X', user_id: 'u-1', organization_id: 'o-1' });
  });

  it('adds the operator in a platform request and marks a support session', () => {
    runWithContext({ requestId: 'PLATFORM1', operatorId: 'op-1' }, () => logger.info('Platform request'));
    runWithContext({ requestId: 'SUPPORT01', userId: 'u-2', organizationId: 'o-2', supportSession: true }, () => logger.info('Support request'));
    const [platform, support] = capture.lines();
    expect(platform).toMatchObject({ reference: 'PLATFORM1', operator_id: 'op-1' });
    expect(platform).not.toHaveProperty('user_id');
    expect(platform).not.toHaveProperty('support_session');
    expect(support).toMatchObject({ support_session: true, user_id: 'u-2' });
  });

  it('carries the reference of the request that queued a job', () => {
    runWithContext({ requestId: 'JOBRUN01', originReference: 'REQUEST1' }, () => logger.info('Job line'));
    expect(capture.lines()[0]).toMatchObject({ reference: 'JOBRUN01', origin_reference: 'REQUEST1' });
  });

  it('cuts string leaves at 500 characters', () => {
    logger.info('Long value', { detail: 'y'.repeat(900) });
    expect((capture.lines()[0].detail as string).length).toBeLessThanOrEqual(501);
  });

  it('cuts a line over 8 KB and marks it truncated, keeping the core fields', () => {
    const many: Record<string, string> = {};
    for (let i = 0; i < 40; i++) many[`field_${i}`] = 'z'.repeat(400);
    runWithContext({ requestId: 'BIGLINE1' }, () => logger.warn('Oversized line', many));
    const [raw] = capture.raw;
    expect(Buffer.byteLength(raw, 'utf8')).toBeLessThanOrEqual(8192);
    const line = JSON.parse(raw) as Record<string, unknown>;
    expect(line).toMatchObject({ truncated: true, message: 'Oversized line', level: 'warn', reference: 'BIGLINE1', service: env.SERVICE_NAME });
  });

  it('leaves an ordinary line unmarked', () => {
    logger.info('Small line', { a: 1 });
    expect(capture.lines()[0]).not.toHaveProperty('truncated');
  });
});
