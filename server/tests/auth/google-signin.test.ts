import express from 'express';
import request from 'supertest';
import app from '../../src/app';
import { disconnectDb } from '../setup/db';
import { msg } from '../setup/i18n';
import { googleRefusalFor, makeGoogleSignInHandlers } from '../../src/modules/auth/google/google-signin.controller';
import { authorizationUrl, readProfile } from '../../src/modules/auth/google/google-signin.service';
import type { GoogleSignInSettings } from '../../src/modules/auth/google/google-signin.config';

/**
 * #754: Google sign-in is an extra sign-in method on the **hosted web build only**.
 *
 * The cases below are written around the constraint rather than the happy path: the owner's reason for "web only" is that a clinic
 * installs this on its own Windows machine and has to open with no internet, so what matters most is that a `local` installation
 * refuses the route itself - not that the button is hidden - and that nothing is sent to Google before that decision is made.
 */
const SETTINGS: GoogleSignInSettings = {
  clientId: 'client-123.apps.googleusercontent.com',
  clientSecret: 'secret-not-used-here',
  redirectUri: 'https://clinic.example.com/api/v1/auth/google/callback',
};

/** Mounts the real handlers behind a router, exactly as `auth.routes.ts` does, with the profile and client a test hands in. */
const mounted = (options: Parameters<typeof makeGoogleSignInHandlers>[0]) => {
  const handlers = makeGoogleSignInHandlers(options);
  const router = express.Router();
  router.get('/google/start', handlers.start);
  router.get('/google/callback', handlers.callback);
  const instance = express();
  instance.use('/api/v1/auth', router);
  return instance;
};

/** A fetch that records the call and fails the test if it is ever reached. */
const neverCalled = () => {
  const calls: string[] = [];
  const fetchImpl = (async (input: string) => {
    calls.push(input);
    throw new Error(`outbound call attempted: ${input}`);
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
};

describe('a local installation refuses Google sign-in on the route itself (#754)', () => {
  it('answers 404 errors.not_in_this_profile for both legs, whatever the settings say', async () => {
    const local = mounted({ caps: { googleSignIn: false }, settings: SETTINGS, profile: 'local' });
    for (const path of ['/api/v1/auth/google/start', '/api/v1/auth/google/callback?code=x&state=y']) {
      const response = await request(local).get(path);
      expect(response.status).toBe(404);
      expect(response.body.message).toBe('errors.not_in_this_profile');
      expect(response.body.error?.profile).toBe('local');
      expect(response.body.error?.route).toBe('/api/v1/auth/google');
    }
  });

  it('refuses before anything is sent to Google, so a clinic with no internet never waits on one', async () => {
    const { calls, fetchImpl } = neverCalled();
    const local = mounted({ caps: { googleSignIn: false }, settings: SETTINGS, fetchImpl, profile: 'local' });
    const response = await request(local).get('/api/v1/auth/google/callback?code=abc&state=abc');
    expect(response.status).toBe(404);
    expect(calls).toEqual([]);
  });

  it('keeps the refusal the capability\'s, so nothing else about a local sign-in changes', () => {
    expect(googleRefusalFor({ googleSignIn: false }, SETTINGS, 'local')).not.toBeNull();
    expect(googleRefusalFor({ googleSignIn: true }, SETTINGS, 'hosted')).toBeNull();
  });
});

describe('the hosted build without an OAuth client (#754)', () => {
  it('answers 503 errors.google_sign_in_not_configured and calls Google for nothing', async () => {
    const { calls, fetchImpl } = neverCalled();
    const hosted = mounted({ caps: { googleSignIn: true }, settings: null, fetchImpl });
    const response = await request(hosted).get('/api/v1/auth/google/start');
    expect(response.status).toBe(503);
    expect(response.body.message).toBe('errors.google_sign_in_not_configured');
    expect(calls).toEqual([]);
  });

  it('is what the test environment is, so the mounted app refuses the route too', async () => {
    // GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI are unset in the test environment: the real router must answer 503, not reach Google.
    const response = await request(app).get('/api/v1/auth/google/start');
    expect(response.status).toBe(503);
    expect(response.body.message).toBe(msg('errors.google_sign_in_not_configured'));
    expect(response.headers['set-cookie']).toBeUndefined();
  });
});

describe('the hosted build with a client (#754)', () => {
  it('sends the browser to Google with the configured client, the registered address and an S256 challenge', async () => {
    const hosted = mounted({ caps: { googleSignIn: true }, settings: SETTINGS });
    const response = await request(hosted).get('/api/v1/auth/google/start');
    expect(response.status).toBe(302);
    const target = new URL(response.headers.location as string);
    expect(target.origin + target.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(target.searchParams.get('client_id')).toBe(SETTINGS.clientId);
    expect(target.searchParams.get('redirect_uri')).toBe(SETTINGS.redirectUri);
    expect(target.searchParams.get('response_type')).toBe('code');
    expect(target.searchParams.get('scope')).toBe('openid email profile');
    expect(target.searchParams.get('code_challenge_method')).toBe('S256');
    // The verifier never travels; only its digest does, and the state is single-use.
    expect((target.searchParams.get('code_challenge') ?? '').length).toBeGreaterThan(20);
    expect((target.searchParams.get('state') ?? '').length).toBeGreaterThan(20);
  });

  it('answers a cancelled sign-in with the bare code too', async () => {
    const { calls, fetchImpl } = neverCalled();
    const hosted = mounted({ caps: { googleSignIn: true }, settings: SETTINGS, fetchImpl });
    const response = await request(hosted).get('/api/v1/auth/google/callback?error=access_denied&state=whatever');
    expect(response.status).toBe(302);
    expect(response.headers.location).toContain('?google_error=google_sign_in_failed');
    expect(calls).toEqual([]);
  });

  it('refuses a callback whose state it never issued, without exchanging anything', async () => {
    const { calls, fetchImpl } = neverCalled();
    const hosted = mounted({ caps: { googleSignIn: true }, settings: SETTINGS, fetchImpl });
    const response = await request(hosted).get('/api/v1/auth/google/callback?code=abc&state=never-issued');
    expect(response.status).toBe(302);
    // The exact address the controller builds: the bare code, which the sign-in screen namespaces itself.
    expect(response.headers.location).toContain('?google_error=google_sign_in_expired');
    expect(response.headers.location).not.toContain('google_error=errors.');
    expect(calls).toEqual([]);
  });
});

describe('what Google says is taken at face value only when it is verified (#754)', () => {
  it('builds the authorization address from the settings and nothing from the request', () => {
    const url = new URL(authorizationUrl(SETTINGS, { state: 's', challenge: 'c' }));
    expect(url.searchParams.get('redirect_uri')).toBe(SETTINGS.redirectUri);
    expect(url.searchParams.get('prompt')).toBe('select_account');
  });

  it('refuses an address Google has not verified', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ email: 'owner@clinic.example', email_verified: false }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
    await expect(readProfile('token', fetchImpl)).rejects.toMatchObject({ messageKey: 'errors.google_email_unverified' });
  });

  it('reads a verified address, lower-cased so it matches the identity table', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ email: ' Owner@Clinic.Example ', email_verified: true }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
    await expect(readProfile('token', fetchImpl)).resolves.toEqual({ email: 'owner@clinic.example' });
  });
});

afterAll(disconnectDb);
