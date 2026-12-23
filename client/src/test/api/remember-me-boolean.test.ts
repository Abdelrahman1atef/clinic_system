import { describe, expect, it, vi } from 'vitest';

/**
 * #467: the server receives `remember_me` as a JSON boolean, and nothing in CI checked the half that builds the request
 * body - `Login.test.tsx` guards what the page passes to `authApi.login`, not what leaves the client. A raw `<input>` submits
 * the string "on", and a coercion to a string would send "true"; both would leave that page test green while the API got
 * form text where it expects a boolean.
 *
 * This runs the real `src/api/auth.ts` with only the axios client mocked, so the assertion is on the posted body.
 */

const post = vi.fn();

vi.mock('../../api/client', () => ({
  default: { post: (...args: unknown[]) => post(...args) },
  applySession: vi.fn(),
  clearSession: vi.fn(),
  enterSupportMode: vi.fn(),
  withLock: (fn: () => unknown) => fn(),
}));

const { login } = await import('../../api/auth');

const bodyOf = (): Record<string, unknown> => post.mock.calls[0][1] as Record<string, unknown>;

describe('remember_me leaves the client as a boolean', () => {
  it('sends a boolean, not the string a raw checkbox would submit', async () => {
    post.mockReset().mockResolvedValue({ data: { user: {}, token: 't' } });
    await login('a@b.test', 'Password123', true);
    expect(post).toHaveBeenCalledWith('/auth/login', { email: 'a@b.test', password: 'Password123', remember_me: true });
    const body = bodyOf();
    expect(typeof body.remember_me).toBe('boolean');
    expect(body.remember_me).not.toBe('on');
    expect(body.remember_me).not.toBe('true');
  });

  it('sends false, not an omitted field, when the box is unticked', async () => {
    post.mockReset().mockResolvedValue({ data: { user: {}, token: 't' } });
    await login('a@b.test', 'Password123', false);
    const body = bodyOf();
    expect(body.remember_me).toBe(false);
    expect(typeof body.remember_me).toBe('boolean');
  });
});
