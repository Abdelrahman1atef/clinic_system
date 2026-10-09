import Transport from 'winston-transport';
import { Request, Response } from 'express';
import { logger } from '../../src/config/logger';
import { errorHandler } from '../../src/middleware/error.middleware';

/** Captures every line the real logger writes, in memory, so the test can inspect the redacted output. */
class CaptureTransport extends Transport {
  lines: Record<string, unknown>[] = [];
  log(info: Record<string, unknown>, callback: () => void) {
    this.lines.push(info);
    callback();
  }
}

const SENSITIVE = {
  password: 'Sup3rSecret!',
  token: 'abcdef0123456789',
  national_id: '1234567890',
  email: 'patient@example.com',
  phone: '+966501234567',
  clinical_notes: 'complaint: chronic chest pain, allergic to penicillin',
};

/** 026 (R14, FR-019): a request carrying every category of sensitive data leaves no trace of it in the log output. */
describe('log redaction (R14, FR-019)', () => {
  let capture: CaptureTransport;
  const originalLevel = logger.level;
  const originalSilent = logger.silent;

  beforeEach(() => {
    capture = new CaptureTransport();
    logger.silent = false;
    logger.level = 'error';
    logger.add(capture);
  });

  afterEach(() => {
    logger.remove(capture);
    logger.silent = originalSilent;
    logger.level = originalLevel;
  });

  const asJson = () => JSON.stringify(capture.lines);

  it('redacts a failing request’s body, query and headers from the captured log output', () => {
    const req = {
      method: 'POST',
      originalUrl: `/api/v1/patients?phone=${encodeURIComponent(SENSITIVE.phone)}`,
      body: { password: SENSITIVE.password, national_id: SENSITIVE.national_id, email: SENSITIVE.email, notes: SENSITIVE.clinical_notes },
      query: { phone: SENSITIVE.phone },
      get: (name: string) => (name.toLowerCase() === 'cookie' ? `clinic_rt=${SENSITIVE.token}` : name.toLowerCase() === 'authorization' ? `Bearer ${SENSITIVE.token}` : undefined),
    } as unknown as Request;
    const res = { status: () => res, json: () => res } as unknown as Response;

    errorHandler(new Error('boom'), req, res, () => undefined);

    const output = asJson();
    for (const value of Object.values(SENSITIVE)) {
      expect(output).not.toContain(value);
    }
    expect(output).not.toContain(SENSITIVE.phone);
    expect(output).toContain('[redacted]');
    // The path survives, without its query string.
    expect(output).toContain('/api/v1/patients');
    expect(output).not.toContain('phone=');
  });

  it('truncates an overly long value instead of dropping the whole line', () => {
    // "body"/"notes"/etc are always fully redacted by key (R14); a plain non-sensitive key proves truncation.
    const req = {
      method: 'GET',
      originalUrl: '/api/v1/x',
      body: {},
      query: { extra: 'y'.repeat(600) },
      get: () => undefined,
    } as unknown as Request;
    const res = { status: () => res, json: () => res } as unknown as Response;

    errorHandler(new Error('boom'), req, res, () => undefined);

    const line = capture.lines.find((l) => (l.query as Record<string, unknown> | undefined)?.extra);
    expect(line).toBeDefined();
    expect((line!.query as Record<string, unknown>).extra).toHaveLength(501);
  });
});
