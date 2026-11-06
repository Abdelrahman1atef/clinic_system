import http from 'http';
import zlib from 'zlib';
import type { AddressInfo } from 'net';
import { env } from '../../src/config/env';
import { prisma, disconnectDb } from '../setup/db';

/**
 * SEC-11 (audit 2026-10-25): the error-tracking SDK is upgraded across majors, so what leaves the process is proved with the REAL SDK and the real transport, not
 * a fake one: a local HTTP listener stands in for the Sentry server, a real event carrying a phone number, a national ID, a card number, a patient's name and the
 * contact details of a patient goes through `reportError`, and every byte the listener received is searched. None of the personal values may be in it, and the
 * reference tag must be (the report is useful). Free text such as a name written inside an error message cannot be recognised and is out of the scrubber's reach
 * (the same before and after the upgrade); structured fields are what `redact` covers.
 */
const PHONE = '0501234567';
const NATIONAL_ID = '1098765432';
const CARD = '4111111111111111';
const NAME = 'Sara Hassan';
const EMAIL = 'sara.hassan@example.com';

describe('error tracking with the real SDK (SEC-11)', () => {
  const bodies: string[] = [];
  let server: http.Server;
  const mutable = env as unknown as Record<string, string | undefined>;
  const saved = mutable.ERROR_TRACKING_DSN;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks);
        const text = raw[0] === 0x1f && raw[1] === 0x8b ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8');
        bodies.push(text);
        res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    mutable.ERROR_TRACKING_DSN = `http://publickey@127.0.0.1:${port}/1`;
  });
  afterAll(async () => {
    mutable.ERROR_TRACKING_DSN = saved;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await disconnectDb();
  });

  it('sends the event, with the reference tag, and no personal value reaches the transport', async () => {
    const { reportError } = await import('../../src/shared/error-tracking');
    const error = new Error(`Failed for ${PHONE} national id ${NATIONAL_ID} card ${CARD} ${EMAIL}`);
    await reportError(error, {
      reference: 'SECREF11',
      route: `/patients/00000000-0000-4000-8000-000000000000?phone=${PHONE}&token=abc123`,
      organizationId: '00000000-0000-4000-8000-0000000000aa',
      userId: '00000000-0000-4000-8000-0000000000bb',
      extra: {
        patient_name: NAME,
        first_name: 'Sara',
        last_name: 'Hassan',
        phone: PHONE,
        national_id: NATIONAL_ID,
        card_number: CARD,
        email: EMAIL,
        note: `call ${PHONE}`,
        nested: { patient: { name: NAME, phone: PHONE } },
      },
    });
    const Sentry = await import('@sentry/node');
    await Sentry.flush(8000);
    await new Promise((resolve) => setTimeout(resolve, 300));

    const sent = bodies.join('\n');
    expect(sent.length).toBeGreaterThan(0);
    expect(sent).toContain('SECREF11'); // the event really left, and carries the reference
    for (const secret of [PHONE, NATIONAL_ID, CARD, NAME, 'Sara', 'Hassan', EMAIL, 'abc123']) {
      const at = sent.indexOf(secret);
      expect({ secret, around: at < 0 ? null : sent.slice(Math.max(0, at - 90), at + secret.length + 30) }).toEqual({ secret, around: null });
    }
  });

  // `@sentry/node` brings @prisma/instrumentation: with the SDK initialised the shared Prisma client must still query, and it must not send a database span
  // (Prisma 5's tracing needs a preview feature this schema does not turn on, and no tracing sample rate is set).
  it('leaves the shared Prisma client working with the SDK initialised, and sends no database spans', async () => {
    const before = bodies.length;
    const rows = await prisma.$queryRaw<{ one: number }[]>`SELECT 1 AS one`;
    expect(Number(rows[0].one)).toBe(1);
    const Sentry = await import('@sentry/node');
    await Sentry.flush(3000);
    const after = bodies.slice(before).join('\n');
    expect(after).not.toMatch(/db\.system|prisma:client/);
  });
});
