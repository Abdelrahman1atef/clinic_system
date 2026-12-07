import { Prisma } from '@prisma/client';
import { errorFields } from '../../src/shared/log/error-fields';

/** 029 US4 (FR-017, research R10): an error is logged by class, code and a scrubbed first line — never its echoed data. */
describe('errorFields (R10, FR-017)', () => {
  it('keeps the class, the first message line and only the stack frames', () => {
    const err = new TypeError('Cannot read properties of undefined\nsecond line with data');
    const fields = errorFields(err);
    expect(fields.error_class).toBe('TypeError');
    expect(fields.error_message).toBe('Cannot read properties of undefined');
    expect(fields.stack).toBeDefined();
    for (const frame of fields.stack!.split('\n')) expect(frame).toMatch(/^ {4}at /);
    expect(fields.stack).not.toContain('second line');
  });

  it('cuts the message to 200 characters', () => {
    expect(errorFields(new Error('x'.repeat(500))).error_message).toHaveLength(200);
  });

  it('never echoes the arguments of a Prisma validation error', () => {
    const message = [
      '',
      'Invalid `prisma.patient.create()` invocation:',
      '',
      '{',
      '  data: {',
      '    first_name: "Sara",',
      '    phone: "+966501234567",',
      '+   last_name: String',
      '  }',
      '}',
      '',
      'Argument `last_name` is missing.',
    ].join('\n');
    const err = new Prisma.PrismaClientValidationError(message, { clientVersion: '5.0.0' });
    const fields = errorFields(err);
    expect(fields.error_class).toBe('PrismaClientValidationError');
    expect(fields.error_message).toBe('Invalid `prisma.patient.create()` invocation:');
    const all = JSON.stringify(fields);
    expect(all).not.toContain('Sara');
    expect(all).not.toContain('+966');
  });

  it('gives a known Prisma error its code and the target field names only', () => {
    const err = new Prisma.PrismaClientKnownRequestError('\nInvalid `prisma.user.create()` invocation:\n\n\nUnique constraint failed on the fields: (`email`)', {
      code: 'P2002',
      clientVersion: '5.0.0',
      meta: { target: ['organization_id', 'email'], value: 'sara@example.com' },
    });
    const fields = errorFields(err);
    expect(fields).toMatchObject({ error_class: 'PrismaClientKnownRequestError', error_code: 'P2002', target: ['organization_id', 'email'] });
    expect(JSON.stringify(fields)).not.toContain('sara@example.com');
  });

  it('describes an HTTP-client error by method, host and status — no query, no body', () => {
    const err = Object.assign(new Error('Request failed with status code 502'), {
      isAxiosError: true,
      config: { method: 'post', url: 'https://sms.example.com/send?key=SECRETKEY&to=0501234567', data: '{"text":"hello Sara"}' },
      response: { status: 502, data: { error: 'bad gateway for 0501234567' } },
    });
    const fields = errorFields(err);
    expect(fields).toMatchObject({ error_class: 'Error', method: 'POST', host: 'sms.example.com', status: 502 });
    const all = JSON.stringify(fields);
    for (const leak of ['SECRETKEY', '0501234567', 'Sara', '/send']) expect(all).not.toContain(leak);
  });

  it('takes a network error code from the cause', () => {
    const err = new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
    expect(errorFields(err)).toMatchObject({ error_class: 'TypeError', error_code: 'ECONNREFUSED' });
  });

  it('keeps only the Prisma initialization error identifier', () => {
    const err = Object.assign(new Error('Database connection failed at postgresql://user:secret@localhost:5434/test'), { errorCode: 'P1001' });
    expect(errorFields(err)).toMatchObject({ error_class: 'Error', error_code: 'P1001' });
    expect(JSON.stringify(errorFields(err))).not.toContain('secret');
  });

  it('describes a thrown non-error value without echoing it', () => {
    expect(errorFields('patient Sara missing')).toEqual({ error_class: 'string', error_message: 'non-error value thrown' });
    expect(errorFields(undefined).error_class).toBe('undefined');
  });
});
