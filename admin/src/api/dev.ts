import api, { applySession } from './client';
import type { SessionResult } from './auth';

/**
 * DEVELOPMENT ONLY (T104): the console's one-click sign-in. Imported solely by `components/DevSignIn.tsx`, which the
 * sign-in page loads behind `import.meta.env.DEV` — a production build contains none of this. The route lives outside the
 * platform prefix (the dev prefix), so the paths step out of the instance's base address.
 */
export const peek = async (): Promise<{ name: string; email: string } | null> => {
  const reply = await api.get<{ admin: { name: string; email: string } }>('../dev/platform-quick-login', { validateStatus: (s) => s === 200 || s === 404 });
  return reply.status === 200 ? reply.data.admin : null;
};

export const signIn = async (): Promise<SessionResult> => {
  const session = (await api.post<SessionResult>('../dev/platform-quick-login', {})).data;
  applySession(session.access_token, session.expires_in);
  return session;
};
