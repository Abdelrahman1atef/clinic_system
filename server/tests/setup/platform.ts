import { randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import type { Express } from 'express';
import type { PlatformRole, PlatformAdminStatus } from '@prisma/client';
import { prisma } from './db';
import { env } from '../../src/config/env';
import { seal } from '../../src/shared/secret-box';
import * as totp from '../../src/shared/totp';
import { totpAad } from '../../src/modules/platform-auth/platform-auth.constants';
import { generateRecoveryCodes } from '../../src/modules/platform-auth/platform-auth.service';
import { SECOND_FACTOR } from '../../src/modules/platform-auth/platform-auth.constants';

/** 027: helpers for the platform realm's tests — administrators, TOTP codes, and a signed-in console session. */
export const PLATFORM_PASSWORD = 'Operator-Pass1';
const API = '/api/v1/platform';

/** The headers a browser on the console's origin sends to the cookie-based routes. */
export const consoleHeaders = () => ({ Origin: new URL(env.ADMIN_URL).origin, 'X-Requested-With': 'clinic-admin' });

export interface TestAdmin {
  id: string;
  email: string;
  role: PlatformRole;
  secret: string;
  recoveryCodes: string[];
}

let sequence = 0;

export const createAdmin = async (
  options: { role?: PlatformRole; status?: PlatformAdminStatus; email?: string; password?: string; enrolled?: boolean } = {}
): Promise<TestAdmin> => {
  sequence += 1;
  const { role = 'platform_owner', status = 'active', password = PLATFORM_PASSWORD, enrolled = status === 'active' } = options;
  const id = randomUUID();
  const email = options.email ?? `operator-${sequence}@platform.test`;
  const secret = totp.generateSecret();
  const codes = generateRecoveryCodes();
  await prisma.platformAdmin.create({
    data: {
      id,
      name: `Operator ${sequence}`,
      email,
      role,
      status,
      password_hash: await bcrypt.hash(password, 4),
      ...(enrolled
        ? { totp_secret: seal(secret, totpAad(id)) as never, recovery_codes: codes.stored as never, factor_enrolled_at: new Date() }
        : {}),
    },
  });
  return { id, email, role, secret, recoveryCodes: codes.plain };
};

/** A code valid right now whose step is newer than the last accepted one (clears the replay marker first). */
export const currentCode = async (admin: TestAdmin, offsetSteps = 0): Promise<string> => {
  await prisma.platformAdmin.update({ where: { id: admin.id }, data: { totp_last_step: null } });
  return totp.codeAt(admin.secret, totp.stepOf(Date.now()) + offsetSteps);
};

export interface PlatformSessionInfo {
  token: string;
  cookie: string;
  admin: TestAdmin;
}

const cookieOf = (res: { headers: Record<string, unknown> }): string => {
  const raw = res.headers['set-cookie'] as string[] | undefined;
  const found = raw?.find((c) => c.startsWith('clinic_prt='));
  if (!found) throw new Error('no clinic_prt cookie');
  return found.split(';')[0];
};

/**
 * Sign-in, following whatever the server asks for. #694 removed the second step, so a password answers with the session itself; the challenge branch
 * stays because the endpoints still exist and the flow is one constant away from coming back. A helper that assumed either shape would have to be
 * rewritten by the reversal it is meant to survive.
 */
export const platformSignIn = async (app: Express, admin: TestAdmin, password = PLATFORM_PASSWORD): Promise<PlatformSessionInfo> => {
  const login = await request(app).post(`${API}/auth/login`).send({ email: admin.email, password });
  if (login.status !== 200) throw new Error(`platform login failed: ${login.status} ${JSON.stringify(login.body)}`);
  if (typeof login.body.data?.access_token === 'string') {
    return { token: login.body.data.access_token as string, cookie: cookieOf(login), admin };
  }
  const verify = await request(app)
    .post(`${API}/auth/factor/verify`)
    .send({ challenge_token: login.body.data.challenge_token, code: await currentCode(admin) });
  if (verify.status !== 200) throw new Error(`platform verify failed: ${verify.status} ${JSON.stringify(verify.body)}`);
  return { token: verify.body.data.access_token as string, cookie: cookieOf(verify), admin };
};

export const platformBearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/**
 * Opens the five-minute step-up window of a signed-in session. #694: with no second factor the window is opened by the password, re-entered; the code
 * branch stays for the reversal.
 */
export const stepUp = async (app: Express, session: PlatformSessionInfo) => {
  const res = await request(app)
    .post(`${API}/auth/step-up`)
    .set(platformBearer(session.token))
    .send(SECOND_FACTOR ? { code: await currentCode(session.admin) } : { password: PLATFORM_PASSWORD });
  if (res.status !== 200) throw new Error(`step-up failed: ${res.status} ${JSON.stringify(res.body)}`);
};

export const PLATFORM_API = API;
