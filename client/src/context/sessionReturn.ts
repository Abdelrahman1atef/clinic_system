/**
 * 014 research R6 (S005-2): after a session expiry the sign-in form offers the email of the user who was signed
 * in. Kept in sessionStorage so closing the tab forgets it on a shared front-desk computer; removed on sign-in and
 * on an explicit sign-out. (The page to return to travels as router state — see ProtectedRoute.)
 */
const LAST_EMAIL_KEY = 'auth.lastEmail';

export const rememberLastEmail = (email: string | undefined) => {
  try {
    if (email) sessionStorage.setItem(LAST_EMAIL_KEY, email);
  } catch {
    // convenience only
  }
};

export const lastEmail = (): string => {
  try {
    return sessionStorage.getItem(LAST_EMAIL_KEY) ?? '';
  } catch {
    return '';
  }
};

export const forgetLastEmail = () => {
  try {
    sessionStorage.removeItem(LAST_EMAIL_KEY);
  } catch {
    // convenience only
  }
};

const AUTH_PAGES = ['/login', '/forgot-password', '/reset-password'];

/** The in-app page to go back to after signing in: only same-app paths, never the sign-in pages themselves. */
export const returnPath = (state: unknown): string | null => {
  const from = (state as { from?: { pathname?: string; search?: string } } | null)?.from;
  const path = from?.pathname;
  if (!path || !path.startsWith('/') || path.startsWith('//') || AUTH_PAGES.includes(path)) return null;
  return path + (from?.search ?? '');
};
