import crypto from 'crypto';
import { AppError } from '../../../shared/errors';
import type { GoogleSignInSettings } from './google-signin.config';

/**
 * #754: the two legs of Google's authorization-code flow, with no dependency beyond Node itself.
 *
 * 1. `authorizationUrl` sends the browser to Google with a single-use `state` and a PKCE challenge (RFC 7636, S256). The verifier
 *    never leaves this server.
 * 2. `exchangeCode` trades the code for an access token over TLS, and `readProfile` asks Google who that token belongs to.
 *
 * The ID token is deliberately not parsed here: the profile is read from Google's own userinfo endpoint with the access token
 * this server obtained itself, so there is no signature to verify and no key cache to keep. `email_verified` must be true - an
 * address Google has not verified is not proof of anything.
 */
export const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
export const GOOGLE_SCOPES = 'openid email profile';

/** How long a call to Google may take before the person gets an answer instead of a spinner. */
const GOOGLE_TIMEOUT_MS = 10_000;

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

/** PKCE: the verifier stays here; only its SHA-256 digest travels to Google. */
export const pkcePair = (): { verifier: string; challenge: string } => {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
};

export const authorizationUrl = (settings: GoogleSignInSettings, input: { state: string; challenge: string }): string => {
  const url = new URL(GOOGLE_AUTHORIZE_URL);
  url.searchParams.set('client_id', settings.clientId);
  url.searchParams.set('redirect_uri', settings.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GOOGLE_SCOPES);
  url.searchParams.set('state', input.state);
  url.searchParams.set('code_challenge', input.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  // The clinic's people often share one machine; the account chooser keeps the previous person's Google account from being used.
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
};

/** Every refusal from Google is one answer to the person: the sign-in did not complete. Nothing about Google's reply is echoed. */
const googleRefused = (why: string): AppError => new AppError(401, 'errors.google_sign_in_failed', { why });

export const exchangeCode = async (
  settings: GoogleSignInSettings,
  input: { code: string; verifier: string },
  fetchImpl: Fetcher = fetch,
): Promise<string> => {
  let response: Response;
  try {
    response = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: input.code,
        code_verifier: input.verifier,
        client_id: settings.clientId,
        client_secret: settings.clientSecret,
        redirect_uri: settings.redirectUri,
      }).toString(),
      signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
    });
  } catch {
    throw googleRefused('unreachable');
  }
  if (!response.ok) throw googleRefused('token_refused');
  const body = (await response.json().catch(() => null)) as { access_token?: unknown } | null;
  const accessToken = typeof body?.access_token === 'string' ? body.access_token : '';
  if (!accessToken) throw googleRefused('no_token');
  return accessToken;
};

/** The verified e-mail Google holds for this token, lower-cased so it matches the identity table's own comparison. */
export const readProfile = async (accessToken: string, fetchImpl: Fetcher = fetch): Promise<{ email: string }> => {
  let response: Response;
  try {
    response = await fetchImpl(GOOGLE_USERINFO_URL, {
      headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
      signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
    });
  } catch {
    throw googleRefused('unreachable');
  }
  if (!response.ok) throw googleRefused('userinfo_refused');
  const body = (await response.json().catch(() => null)) as { email?: unknown; email_verified?: unknown } | null;
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email) throw googleRefused('no_email');
  // An address Google has not verified proves nothing about who is signing in, so it is refused rather than trusted.
  if (body?.email_verified !== true) throw new AppError(401, 'errors.google_email_unverified');
  return { email };
};
