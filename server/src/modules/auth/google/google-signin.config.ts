import { capabilities, env, type DeploymentCapabilities } from '../../../config/env';

/**
 * #754: Google sign-in is an extra way to sign in **on the hosted web build only**, and it is off until an operator has created
 * an OAuth client and put its three values in the environment. The desktop/local profile must open with no internet, so a
 * sign-in that depends on Google can never be its route in - `capabilities.googleSignIn` is false there and these settings are
 * never read (see `capabilitiesOf` in `config/env.ts`).
 */
export type GoogleSignInSettings = {
  clientId: string;
  clientSecret: string;
  /** The exact address registered on the OAuth client: `<api>/api/v1/auth/google/callback`. Never derived from the request. */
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

/**
 * Whether the sign-in screen may offer the button: the profile has the capability **and** a client is configured. The screen
 * asks `GET /api/v1/auth/installation`, so a button is never shown for a route that would refuse it.
 */
export const googleSignInOffered = (
  caps: Pick<DeploymentCapabilities, 'googleSignIn'> = capabilities,
  settings: GoogleSignInSettings | null = googleSignInSettings,
): boolean => caps.googleSignIn && settings !== null;
