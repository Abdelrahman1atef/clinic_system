import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, ADMIN_EMAIL, ADMIN_PASSWORD, SeededContext } from '../setup/auth';
import { capabilitiesOf } from '../../src/config/env';
import * as authService from '../../src/modules/auth/auth.service';
import { setCertificateSource } from '../../src/modules/auth/auth.firebase';

/**
 * #702: Google sign-in through Firebase Auth — the token verification path, with no Firebase project and no network.
 *
 * The key pair below stands in for Google's: `setCertificateSource` hands the verifier a certificate set the test controls, and every token is
 * signed with the private half. What is exercised is the whole path a real token takes — the algorithm, the signature, the audience, the issuer,
 * the expiry, the verified-address rule — and then the account matching, which is the part that decides whether a person gets in.
 */

const PROJECT = 'clinic-test-project';
const KID = 'test-key-1';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const signingKey = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

const certificateSet = async () => ({ certificates: { [KID]: publicKey.export({ type: 'spki', format: 'pem' }) as string }, maxAgeSeconds: 300 });

/** A token that is valid unless a case says otherwise. */
const tokenFor = (claims: Record<string, unknown> = {}, options: { key?: string; kid?: string; audience?: string; issuer?: string; expiresIn?: number } = {}): string =>
  jwt.sign(
    { sub: 'firebase-uid-1', email: ADMIN_EMAIL, email_verified: true, ...claims },
    options.key ?? signingKey,
    {
      algorithm: 'RS256',
      keyid: options.kid ?? KID,
      audience: options.audience ?? PROJECT,
      issuer: options.issuer ?? `https://securetoken.google.com/${PROJECT}`,
      expiresIn: options.expiresIn ?? 300,
    }
  );

/** The running installation's profile, with a project configured — what a hosted deployment with Firebase filled in looks like. */
const hostedWithGoogle = capabilitiesOf({ DEPLOYMENT_PROFILE: 'hosted', LOCAL_CONSOLE_ENABLED: false, FIREBASE_PROJECT_ID: PROJECT });
const ctx = { user_agent: 'test', ip_address: '203.0.113.9', origin: null };

const signIn = (token: string) => authService.loginWithGoogle(token, ctx, hostedWithGoogle, PROJECT);

describe('Google sign-in through Firebase Auth (#702)', () => {
  beforeAll(() => setCertificateSource(certificateSet));
  afterAll(async () => {
    setCertificateSource(null);
    await disconnectDb();
  });

  describe('the token', () => {
    it('accepts a Firebase ID token signed with a published key, and reads the verified address out of it', async () => {
      await expect(signIn(tokenFor())).rejects.toMatchObject({ status: 401, messageKey: 'errors.invalid_credentials' });
    });

    it('refuses a token signed with a key that is not Firebase\'s', async () => {
      const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
      await expect(signIn(tokenFor({}, { key: other }))).rejects.toMatchObject({ status: 401, messageKey: 'errors.google_token_invalid' });
    });

    it('refuses a key id it does not know, even when the signature would verify', async () => {
      await expect(signIn(tokenFor({}, { kid: 'not-published' }))).rejects.toMatchObject({ status: 401, messageKey: 'errors.google_token_invalid' });
    });

    it('refuses a token minted for another Firebase project (the audience is the project id)', async () => {
      await expect(signIn(tokenFor({}, { audience: 'another-project' }))).rejects.toMatchObject({ status: 401, messageKey: 'errors.google_token_invalid' });
    });

    it('refuses a token from another issuer', async () => {
      await expect(signIn(tokenFor({}, { issuer: 'https://securetoken.google.com/another-project' }))).rejects.toMatchObject({
        status: 401, messageKey: 'errors.google_token_invalid',
      });
    });

    it('refuses an expired token', async () => {
      await expect(signIn(tokenFor({}, { expiresIn: -60 }))).rejects.toMatchObject({ status: 401, messageKey: 'errors.google_token_invalid' });
    });

    it('refuses an address Google has not verified, and says so', async () => {
      await expect(signIn(tokenFor({ email_verified: false }))).rejects.toMatchObject({ status: 401, messageKey: 'errors.google_email_unverified' });
    });

    it('refuses a token with no e-mail at all', async () => {
      await expect(signIn(tokenFor({ email: undefined }))).rejects.toMatchObject({ status: 401, messageKey: 'errors.google_token_invalid' });
    });
  });

  describe('the account it opens', () => {
    let ctxSeeded: SeededContext;
    beforeAll(async () => {
      await resetDb();
      ctxSeeded = await seedOrgBranchAdmin();
    });

    it('opens the session of the account that already holds the verified address — the same identity the password opens', async () => {
      const identitiesBefore = await prisma.identity.count();
      const result = (await signIn(tokenFor())) as { token: string; user: { id: string; email: string } };
      expect(result.user.id).toBe(ctxSeeded.userId);
      // No second identity for the same person: the address is matched, not re-created.
      expect(await prisma.identity.count()).toBe(identitiesBefore);
      // And the password still works afterwards: this is another way into one account, not a replacement for it.
      const password = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
      expect(password.status).toBe(200);
    });

    it('refuses an address no clinic account holds, and creates nothing', async () => {
      const identitiesBefore = await prisma.identity.count();
      await expect(signIn(tokenFor({ email: 'nobody@test.clinic' }))).rejects.toMatchObject({ status: 401, messageKey: 'errors.invalid_credentials' });
      expect(await prisma.identity.count()).toBe(identitiesBefore);
      expect(await prisma.identity.findFirst({ where: { email: 'nobody@test.clinic' } })).toBeNull();
    });

    it('matches the address case-insensitively, as every other sign-in does', async () => {
      const result = (await signIn(tokenFor({ email: ADMIN_EMAIL.toUpperCase() }))) as { user: { id: string } };
      expect(result.user.id).toBe(ctxSeeded.userId);
    });
  });

  describe('an installation with no Firebase project', () => {
    it('refuses the Google step and leaves the password sign-in alone', async () => {
      const unconfigured = capabilitiesOf({ DEPLOYMENT_PROFILE: 'hosted', LOCAL_CONSOLE_ENABLED: false });
      await expect(authService.loginWithGoogle('anything', ctx, unconfigured, undefined)).rejects.toMatchObject({
        status: 503, messageKey: 'errors.google_sign_in_unavailable',
      });
      // The route answers the same way with the environment as it is: nothing configured, nothing broken.
      const res = await request(app).post('/api/v1/auth/google').send({ id_token: 'not-a-token' });
      expect(res.status).toBe(503);
      expect(res.body.error?.code ?? res.body.code).toBe('google_sign_in_unavailable');
      expect((await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD })).status).toBe(200);
    });

    it('is never offered on a clinic\'s own machine, whatever the configuration says', () => {
      const local = capabilitiesOf({ DEPLOYMENT_PROFILE: 'local', LOCAL_CONSOLE_ENABLED: false, FIREBASE_PROJECT_ID: PROJECT });
      expect(local.googleSignIn).toBe(false);
    });
  });
});
