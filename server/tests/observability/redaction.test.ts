import { errorHandler } from '../../src/middleware/error.middleware';
import { captureLogs, LogCapture } from '../setup/log-capture';
import type { Request, Response } from 'express';

const SENSITIVE = {
  password: 'Sup3rSecret!',
  token: 'abcdef0123456789',
  national_id: '1234567890',
  email: 'patient@example.com',
  phone: '+966501234567',
  clinical_notes: 'complaint: chronic chest pain, allergic to penicillin',
};

/**
 * 026 (R14, FR-019) / 029 (FR-013): a failing request carrying every category of sensitive data leaves no trace of
 * it in the log output — not masked inside an echoed body/query/headers, but never echoed at all (contracts/log-line.md
 * rule 3; superseded by this stricter rule: the error line never carries `body`, `query` or `headers` keys).
 */
describe('log redaction (R14, FR-019, FR-013)', () => {
  let capture: LogCapture;
  beforeEach(() => {
    capture = captureLogs();
  });
  afterEach(() => capture.restore());

  it('never echoes a failing request’s body, query or headers', () => {
    const req = {
      method: 'POST',
      originalUrl: `/api/v1/patients?phone=${encodeURIComponent(SENSITIVE.phone)}`,
      body: { password: SENSITIVE.password, national_id: SENSITIVE.national_id, email: SENSITIVE.email, notes: SENSITIVE.clinical_notes },
      query: { phone: SENSITIVE.phone },
      get: (name: string) => (name.toLowerCase() === 'cookie' ? `clinic_rt=${SENSITIVE.token}` : name.toLowerCase() === 'authorization' ? `Bearer ${SENSITIVE.token}` : undefined),
    } as unknown as Request;
    const res = { status: () => res, json: () => res, req } as unknown as Response;

    errorHandler(new Error('boom'), req, res, () => undefined);

    const [line] = capture.events('http.error');
    for (const key of ['body', 'query', 'headers', 'path']) expect(line).not.toHaveProperty(key);
    const output = capture.text();
    for (const value of Object.values(SENSITIVE)) expect(output).not.toContain(value);
    // The route survives, as a low-cardinality pattern, without its query string.
    expect(line.route).toBe('/api/v1/patients');
    expect(output).not.toContain('phone=');
  });

  it('cuts an overly long error message instead of dropping the whole line', () => {
    const req = { method: 'GET', originalUrl: '/api/v1/x', get: () => undefined } as unknown as Request;
    const res = { status: () => res, json: () => res, req } as unknown as Response;

    errorHandler(new Error(`boom ${'y'.repeat(600)}`), req, res, () => undefined);

    const [line] = capture.events('http.error');
    expect(line.error_message).toHaveLength(200);
  });
});
