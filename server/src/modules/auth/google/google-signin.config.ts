import { env } from '../../../config/env';

/**
 * #754: Google sign-in is an extra way to sign in **on the hosted web build only**, and it is off until an operator has created
 * an OAuth client and put its three values in the environment. The desktop/local profile must open with no internet, so a
 * sign-in that depends on Google can never be its route in - `capabilities.googleSignIn` is false there and these settings are
 * never read (see `capabilitiesOf` in `config/env.ts`).
 */
export type GoogleSignInSettings = {
  clientId: string;
  clientSecret: string;
  /**
   * The exact address registered on the OAuth client: `<the clinic app's public origin>/api/v1/auth/google/callback` - on the app's
   * address, never the API's, because the session cookie is host-only and the app reaches `/api` through its own origin. Never derived
   * from the request (a Host header is whatever the caller sends). The reasoning lives in one place: docs/operations/google-sign-in.md.
   */
  redirectUri: string;
};

type GoogleEnv = Pick<typeof env, 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET' | 'GOOGLE_REDIRECT_URI'>;

/** The client, or null when the installation was not given one. All three or nothing: half a client cannot sign anyone in. */
export const googleSignInSettingsOf = (vars: GoogleEnv): GoogleSignInSettings | null => {
  const clientId = (vars.GOOGLE_CLIENT_ID ?? '').trim();
  const clientSecret = (vars.GOOGLE_CLIENT_SECRET ?? '').trim();
  const redirectUri = (vars.GOOGLE_REDIRECT_URI ?? '').trim();
  return clientId && clientSecret && redirectUri ? { clientId, clientSecret, redirectUri } : null;
};

/** What this installation was given. */
export const googleSignInSettings: GoogleSignInSettings | null = googleSignInSettingsOf(env);
