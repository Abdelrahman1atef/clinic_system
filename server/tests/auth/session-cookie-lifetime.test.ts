import type { Response } from 'express';
import { cookieLifetimeOf, SESSION_COOKIE_NAME, setSessionCookie } from '../../src/shared/cookies';
import { AppError } from '../../src/shared/errors';

/**
 * #470: a session cookie's `Max-Age` is the session's own remaining absolute lifetime, and the writer has no default to fall
 * back on. These are the two halves of that: the value that is written, and the refusal when there is no value to write.
 */

const recorder = () => {
  const appended: string[] = [];
  const res = { append: (key: string, value: string) => { if (key === 'Set-Cookie') appended.push(value); } } as unknown as Response;
  return { res, appended };
};

const maxAgeOf = (cookie: string): number | undefined => {
  const found = /Max-Age=(\d+)/.exec(cookie);
  return found ? Number(found[1]) : undefined;
};

describe('the session cookie writes the lifetime it is given', () => {
  it('writes the session’s own value, not a substituted one', () => {
    const { res, appended } = recorder();
    setSessionCookie(res, 'token-abc', { maxAgeSeconds: 3600 });
    expect(appended).toHaveLength(1);
    expect(maxAgeOf(appended[0])).toBe(3600);
    expect(appended[0].startsWith(`${SESSION_COOKIE_NAME}=token-abc;`)).toBe(true);
    expect(appended[0]).toContain('HttpOnly');
    expect(appended[0]).toContain('SameSite=Strict');
    expect(appended[0]).toContain('Path=/api/v1/auth');
  });

  it('writes a platform lifetime when that is what the call site passes', () => {
    const { res, appended } = recorder();
    setSessionCookie(res, 'token-abc', { name: 'clinic_prt', path: '/api/v1/platform/auth', maxAgeSeconds: 8 * 60 * 60 });
    expect(maxAgeOf(appended[0])).toBe(28800);
    expect(appended[0]).toContain('Path=/api/v1/platform/auth');
  });
});

describe('the writer refuses rather than inventing a lifetime', () => {
  const cases: [string, unknown][] = [
    ['no value at all', undefined],
    ['zero', 0],
    ['a negative value', -1],
    ['not a number', Number.NaN],
  ];

  it.each(cases)('%s', (_label, value) => {
    const { res, appended } = recorder();
    expect(() => setSessionCookie(res, 'token-abc', { maxAgeSeconds: value as number })).toThrow(AppError);
    expect(appended).toHaveLength(0);
  });

  it('answers with the service-unavailable error, so the request fails rather than the cookie being wrong', () => {
    const { res } = recorder();
    try {
      setSessionCookie(res, 'token-abc', { maxAgeSeconds: undefined as unknown as number });
      throw new Error('the writer should have refused');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).status).toBe(500);
      expect((error as AppError).messageKey).toBe('errors.service_unavailable');
    }
  });
});

describe('cookieLifetimeOf reads the lifetime off the session', () => {
  it('returns the value the session carries', () => {
    expect(cookieLifetimeOf({ refresh_expires_in: 43200 })).toBe(43200);
  });

  it.each([[undefined], [0], [-1], [Number.NaN]])('refuses %p', (value) => {
    expect(() => cookieLifetimeOf({ refresh_expires_in: value as number })).toThrow(AppError);
  });
});
