import bcrypt from 'bcryptjs';
import { prisma } from './db';
import * as totp from '../../src/shared/totp';
import { seal } from '../../src/shared/secret-box';
import * as recoveryCodes from '../../src/shared/recovery-codes';
import { totpAad } from '../../src/modules/mfa/mfa.service';
import { ADMIN_PASSWORD, type SeededContext } from './auth';
import type { SystemRoleSlug } from '../../src/config/permissions';

/** 035 (§6 rule 31): the person behind a membership — the factor and the password live on it. */
export const identityOf = async (userId: string): Promise<string> =>
  (await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { identity_id: true } })).identity_id;

/** The person's factor columns (035: on the identity), for assertions. */
export const factorOf = async (userId: string) =>
  prisma.identity.findUniqueOrThrow({
    where: { id: await identityOf(userId) },
    select: { totp_secret: true, totp_last_step: true, recovery_codes: true, mfa_enrolled_at: true },
  });

/** 028 (rule 22): turns a staff factor on directly in the database — the sign-in tests start from an enrolled user. */
export const enrolFactor = async (userId: string): Promise<{ secret: string; recoveryCodes: string[] }> => {
  const secret = totp.generateSecret();
  const codes = recoveryCodes.generate();
  const identityId = await identityOf(userId);
  await prisma.identity.update({
    where: { id: identityId },
    data: { totp_secret: seal(secret, totpAad(identityId)) as never, totp_last_step: null, recovery_codes: codes.stored as never, mfa_enrolled_at: new Date() },
  });
  return { secret, recoveryCodes: codes.plain };
};

/** A code valid right now whose step is newer than the last accepted one (clears the replay marker first). */
export const freshCode = async (userId: string, secret: string, offsetSteps = 0): Promise<string> => {
  await prisma.identity.update({ where: { id: await identityOf(userId) }, data: { totp_last_step: null } });
  return totp.codeAt(secret, totp.stepOf(Date.now()) + offsetSteps);
};

/** A code for the current step that does not touch the replay marker. */
export const rawCode = (secret: string, offsetSteps = 0): string => totp.codeAt(secret, totp.stepOf(Date.now()) + offsetSteps);

/** Creates an active user with exactly these roles, without signing in (a signed-in call would stop at the challenge). */
export const createStaff = async (ctx: SeededContext, slugs: SystemRoleSlug[], email?: string) => {
  const address = email ?? `${slugs.join('-')}-${Math.random().toString(36).slice(2, 8)}@test.clinic`;
  const user = await prisma.user.create({
    data: {
      organization_id: ctx.organizationId,
      branch_id: ctx.branchId,
      email: address,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: slugs[0] ?? 'NoRole',
      last_name: 'Staff',
      user_roles: { create: slugs.map((slug) => ({ role_id: ctx.roles[slug] })) },
    },
  });
  return { userId: user.id, email: address };
};
