/**
 * 027 (R5, MVP v1.22 §25 P8): resets a platform administrator's authenticator from the server — the recovery path when
 * the only owner has lost the device and every recovery code. Compiled as `dist/cli/platform-reset-factor.js`.
 *
 *   --email <email>   required: the administrator whose authenticator is cleared
 *
 * Requires shell access to the deployment (the same trust as the bootstrap command). The account goes back to
 * `active`; every session ends (#694: with no second step the sign-out is the whole recovery). Writes a platform
 * audit entry (`auth.factor_reset_cli`) naming the operating-system user and host.
 */
import os from 'os';
import prisma from '../config/db';
import redis from '../config/redis';
import * as adminRepository from '../modules/platform-admin/platform-admin.repository';
import * as platformAuditService from '../modules/platform-audit/platform-audit.service';
import * as platformAuthService from '../modules/platform-auth/platform-auth.service';
import { SECOND_FACTOR } from '../modules/platform-auth/platform-auth.constants';

export class PlatformResetRefusal extends Error {}

/** The core of the command — no process I/O, so it is directly testable. */
export const runPlatformResetFactor = async (email: string) => {
  const admin = await adminRepository.findByEmail(email);
  if (!admin) throw new PlatformResetRefusal(`no platform administrator "${email}"`);
  if (admin.status === 'deactivated') throw new PlatformResetRefusal('the administrator is deactivated — reactivate them from the console first');
  // #694: with no second step there is no factor to clear and no set-up to send the administrator back to. The command keeps its other half, which is
  // the part that was doing the recovering anyway: every session ends, so a lost device stops being a way in.
  const updated = await adminRepository.resetFactor(admin.id, SECOND_FACTOR ? 'pending_factor' : 'active');
  await platformAuthService.revokeAllSessions(admin.id);
  await platformAuditService.record({
    platform_admin_id: null,
    action: 'auth.factor_reset_cli',
    target_type: 'platform_admin',
    target_id: admin.id,
    outcome: 'success',
    changes: { os_user: os.userInfo().username, host: os.hostname() },
  });
  return updated;
};

const main = async () => {
  try {
    const index = process.argv.indexOf('--email');
    const email = index >= 0 ? process.argv[index + 1] : undefined;
    if (!email) throw new PlatformResetRefusal('--email is required');
    const admin = await runPlatformResetFactor(email);
    console.log(`authenticator reset: ${admin.email} must set up a new one at the next sign-in`);
  } catch (err) {
    console.error(`platform reset refused: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
};

if (require.main === module) {
  void main().finally(async () => {
    await prisma.$disconnect();
    redis.disconnect();
  });
}
