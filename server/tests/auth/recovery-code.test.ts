/**
 * 079 (#531): the route the sign-in screen's offline reset posts to, as the app serves it.
 *
 * What this file proves is the wiring, not the rules: `POST /api/v1/auth/recovery-code` is mounted, takes JSON, refuses a password that fails rule 7
 * before it reaches the reset at all, and answers with the envelope the client reads - including the profile refusal a hosted build gives. The reset
 * itself is `tests/recovery/http.test.ts` (with the code file on a temporary disk and no database) and `tests/recovery/reset-admin.test.ts` (the rules
 * the CLI has always had).
 *
 * The reset module is replaced here on purpose: this case is about the route, and a real one would need a clinic's code file and a database row per
 * run for a question that is already answered twice elsewhere.
 */
import request from 'supertest';

import app from '../../src/app';
import { msg } from '../setup/i18n';
import { AppError } from '../../src/shared/errors';
import { resetWithRecoveryCode } from '../../src/recovery/http';

jest.mock('../../src/recovery/http', () => ({
  ...jest.requireActual('../../src/recovery/http'),
  resetWithRecoveryCode: jest.fn(),
}));

const reset = resetWithRecoveryCode as jest.MockedFunction<typeof resetWithRecoveryCode>;

const BODY = { code: 'ABCD-EFGH-JKLM', newPassword: 'Strong123' };

describe('POST /api/v1/auth/recovery-code (079 #531)', () => {
  it('answers with the rotated code and where it was written', async () => {
    reset.mockResolvedValue({ new_code: 'K7QM-3XTP-9RWD', code_file: 'C:\\ProgramData\\Kelancare\\Configuration\\recovery-code.txt', email: 'owner@elnasr.clinic' });

    const response = await request(app).post('/api/v1/auth/recovery-code').send(BODY);

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({
      new_code: 'K7QM-3XTP-9RWD',
      code_file: 'C:\\ProgramData\\Kelancare\\Configuration\\recovery-code.txt',
      email: 'owner@elnasr.clinic',
    });
    expect(reset).toHaveBeenCalledWith({ code: BODY.code, password: BODY.newPassword });
  });

  it('refuses a password that fails rule 7 before the reset is reached', async () => {
    reset.mockClear();
    const response = await request(app).post('/api/v1/auth/recovery-code').send({ code: BODY.code, newPassword: 'short' });

    // The house rule for a validation failure is 400 (`validateRequest`), and the sentence is the catalogue's, not the key.
    expect(response.status).toBe(400);
    expect(response.body.message).toBe(msg('errors.validation_error'));
    expect(reset).not.toHaveBeenCalled();
  });

  it('refuses a request with no code at all', async () => {
    reset.mockClear();
    const response = await request(app).post('/api/v1/auth/recovery-code').send({ newPassword: 'Strong123' });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe(msg('errors.validation_error'));
    expect(reset).not.toHaveBeenCalled();
  });

  it('passes the profile refusal through as the 404 the screen reads', async () => {
    reset.mockRejectedValue(
      new AppError(404, 'errors.not_in_this_profile', { route: '/api/v1/auth/recovery-code', profile: 'hosted', reason: 'a hosted build sends a link' }),
    );

    const response = await request(app).post('/api/v1/auth/recovery-code').send(BODY);

    expect(response.status).toBe(404);
    // The envelope carries the sentence a person reads (`utils/response.ts` translates the key), and the machine-readable detail beside it.
    expect(response.body.message).toBe(msg('errors.not_in_this_profile'));
    expect(response.body.error).toEqual(expect.objectContaining({ profile: 'hosted', route: '/api/v1/auth/recovery-code' }));
  });

  it('answers a wrong code as a 400 with its own key', async () => {
    reset.mockRejectedValue(new AppError(400, 'errors.recovery_code_wrong', { reason: 'wrong-code' }));

    const response = await request(app).post('/api/v1/auth/recovery-code').send(BODY);

    expect(response.status).toBe(400);
    expect(response.body.message).toBe(msg('errors.recovery_code_wrong'));
    expect(response.body.error).toEqual(expect.objectContaining({ reason: 'wrong-code' }));
  });
});
