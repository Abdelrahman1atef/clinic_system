import type { Request, Response } from 'express';
import { capabilities, env, type DeploymentCapabilities } from '../../../config/env';
import { errorResponse } from '../../../utils/response';
import { clientIp, userAgent } from '../../../shared/request-meta';
import { consumeChallenge, newChallengeToken, storeChallenge } from '../../../shared/challenge';
import { cookieLifetimeOf, setSessionCookie } from '../../../shared/cookies';
import { isAppError } from '../../../shared/errors';
import * as authService from '../auth.service';
import { requestOrigin } from '../auth.controller';
import { isHandoff } from '../auth.handoff';
import { googleSignInSettings, type GoogleSignInSettings } from './google-signin.config';
import * as google from './google-signin.service';

/**
 * #754: Google sign-in — two routes, both of which refuse themselves on an installation that is not the hosted web build.
 *
 * The refusal is the feature's constraint, not a nicety: a clinic installs the desktop build on its own Windows machine and has to
 * be able to open with no internet, so a route that needs Google must answer "not in this installation" there rather than exist
 * and fail at Google. `googleRefusalFor` decides that in one place, and the handlers are built by a factory so a test can hand in
 * the local profile's capabilities and prove the refusal on the route itself.
 */
/** A message key without its `errors.` namespace: what the sign-in screen's address carries. */
export const codeOf = (messageKey: string): string => messageKey.replace(/^errors\./, '');

const STATE_NAMESPACE = 'clinic-google';
/** The person has ten minutes between leaving for Google and coming back; the state is spent the moment it is used. */
const STATE_TTL_SECONDS = 10 * 60;

export type GoogleRefusal = { status: number; messageKey: string; details: Record<string, unknown> };

/** Null when this installation may sign people in with Google; otherwise the answer it gives instead. */
export const googleRefusalFor = (
  caps: Pick<DeploymentCapabilities, 'googleSignIn'>,
  settings: GoogleSignInSettings | null,
  profile: DeploymentProfileLike = env.DEPLOYMENT_PROFILE,
): GoogleRefusal | null => {
  if (!caps.googleSignIn) {
    return {
      status: 404,
      messageKey: 'errors.not_in_this_profile',
      details: {
        route: '/api/v1/auth/google',
        profile,
        reason: 'a clinic installation opens with its own e-mail and password and must not need Google, or the internet, to sign in',
      },
    };
  }
  if (!settings) return { status: 503, messageKey: 'errors.google_sign_in_not_configured', details: {} };
  return null;
};

type DeploymentProfileLike = 'hosted' | 'local';

export type GoogleSignInHandlers = { start: (req: Request, res: Response) => Promise<void>; callback: (req: Request, res: Response) => Promise<void> };

export const makeGoogleSignInHandlers = (
  options: {
    caps?: Pick<DeploymentCapabilities, 'googleSignIn'>;
    settings?: GoogleSignInSettings | null;
    fetchImpl?: google.Fetcher;
    /** The profile the refusal names. Passed in only by tests; the running app reads it from the environment. */
    profile?: DeploymentProfileLike;
  } = {},
): GoogleSignInHandlers => {
  const caps = options.caps ?? capabilities;
  const profile = options.profile ?? env.DEPLOYMENT_PROFILE;
  const settings = options.settings === undefined ? googleSignInSettings : options.settings;
  const fetchImpl = options.fetchImpl ?? fetch;

  const refused = (res: Response): boolean => {
    const refusal = googleRefusalFor(caps, settings, profile);
    if (!refusal) return false;
    errorResponse(res, refusal.status, refusal.messageKey, refusal.details);
    return true;
  };

  /**
   * Back to the sign-in screen with the answer as a code the screen translates - a redirect flow has no JSON body to read.
   *
   * **The URL carries the bare code** (`google_sign_in_expired`), not the catalogue's full key: the address is the interface between
   * this server and the app, and a screen should not have to know whether a key is namespaced. `codeOf` is the one place that decides
   * it, so the two sides cannot end up prefixing the same message twice.
   */
  const backToSignIn = (res: Response, query: string): void => {
    const base = env.CLIENT_URL.replace(/\/+$/, '');
    res.redirect(302, `${base}/login?${query}`);
  };

  const start = async (req: Request, res: Response): Promise<void> => {
    if (refused(res) || !settings) return;
    const remember = ['1', 'true'].includes(String(req.query.remember ?? '').toLowerCase());
    const state = newChallengeToken();
    const { verifier, challenge } = google.pkcePair();
    await storeChallenge(STATE_NAMESPACE, state, { verifier, remembered: remember }, STATE_TTL_SECONDS);
    res.redirect(302, google.authorizationUrl(settings, { state, challenge }));
  };

  const callback = async (req: Request, res: Response): Promise<void> => {
    if (refused(res) || !settings) return;
    // Google reports a refusal (the person pressed Cancel) on the same address; it is not an error of ours.
    if (typeof req.query.error === 'string') return backToSignIn(res, 'google_error=google_sign_in_failed');
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const held = state ? await consumeChallenge<{ verifier: string; remembered?: boolean }>(STATE_NAMESPACE, state) : null;
    // A missing state is a replayed, expired or forged callback: refused before anything is sent to Google.
    if (!held) return backToSignIn(res, 'google_error=google_sign_in_expired');
    if (!code) return backToSignIn(res, 'google_error=google_sign_in_failed');
    try {
      const accessToken = await google.exchangeCode(settings, { code, verifier: held.verifier }, fetchImpl);
      const profile = await google.readProfile(accessToken, fetchImpl);
      const result = await authService.signInWithGoogle(
        profile.email,
        { user_agent: userAgent(req), ip_address: clientIp(req), origin: requestOrigin(req), remembered: held.remembered === true },
        { ip_address: clientIp(req), user_agent: userAgent(req) },
      );
      // A second step or a clinic chooser has no screen in a redirect flow; the password route has both.
      if ('challenge' in result || authService.isChoice(result) || isHandoff(result)) {
        return backToSignIn(res, 'google_error=google_sign_in_choose_clinic');
      }
      setSessionCookie(res, result.refreshToken, { maxAgeSeconds: cookieLifetimeOf(result) });
      return backToSignIn(res, 'google=signed_in');
    } catch (err) {
      const key = isAppError(err) ? err.messageKey : 'errors.google_sign_in_failed';
      return backToSignIn(res, `google_error=${encodeURIComponent(codeOf(key))}`);
    }
  };

  return { start, callback };
};

/** What the router mounts. The guards live in the handlers, so a route that exists cannot be reached without its profile. */
export const googleSignInHandlers = makeGoogleSignInHandlers();
