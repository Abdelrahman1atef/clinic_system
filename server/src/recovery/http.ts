/**
 * 079 (#531) — the way back in, from the sign-in screen of a clinic's own machine.
 *
 * A clinic's installation has no mail relay (`EMAIL_PROVIDER=none`, WP-02 `availability-matrix.md` §4.4), so the hosted *forgot password* - build a
 * link, e-mail it - reaches nobody there. The capability that exists instead is the installation's own recovery code: printed in the install summary,
 * written to `Configuration\recovery-code.txt` readable by administrators only, and verified by `reset-admin.ps1` / `reset-admin-cli.js` at the
 * machine. This module is that same reset, reached from the browser the person is already looking at, instead of only from a Start-menu shortcut.
 *
 * The rules are not re-implemented here. `resetAdminPassword` owns the whole path - a file whose halves disagree is refused before the code is
 * compared, the code is checked with the same alphabet and hashing, the password is written through `runSetPassword` (the one place an Owner's
 * password is written again, so rule 7, the weak-password list, the ended sessions and the clinic's audit row are the product's own), the code is
 * rotated, and every attempt lands on the platform audit trail. What this file adds is: the file's place on the machine, and the refusal a hosted
 * installation gives when it is asked for a local-only route.
 */
import path from 'path';

import { env, type DeploymentProfile } from '../config/env';
import { AppError } from '../shared/errors';
import { resetAdminPassword, type ResetDependencies, type ResetOutcome } from './reset-admin';
import { defaultDependencies } from './reset-admin-cli';

/**
 * Where the installer wrote the code. `RECOVERY_CODE_FILE` overrides it, which is what the tests use and what an installation whose data folder was
 * moved needs; otherwise it is the same path the installer, the reset tool and the docs name - `%ProgramData%\Kelancare\Configuration\recovery-code.txt`.
 */
export const recoveryCodeFile = (): string =>
  env.RECOVERY_CODE_FILE !== '' ? env.RECOVERY_CODE_FILE : path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'Kelancare', 'Configuration', 'recovery-code.txt');

/**
 * A local-only route, refused the way every other profile-only route is refused (`shared/profile-routes.ts`): 404 with the profile and the reason,
 * because a bare 404 sends a clinic looking for a bug. The hosted build keeps its e-mail flow and never reaches this.
 */
export const assertLocalProfile = (route: string, profile: DeploymentProfile = env.DEPLOYMENT_PROFILE): void => {
  if (profile === 'local') return;
  throw new AppError(404, 'errors.not_in_this_profile', {
    route,
    profile,
    reason: 'resetting a password with the installation\'s recovery code exists on a clinic\'s own machine, where there is no mail relay; the hosted build sends a reset link',
  });
};

/** What a refusal means for the screen: a message key, and the reason for the log. Never the code, never the password. */
const messageKeyFor = (outcome: ResetOutcome): string => {
  switch (outcome.refusal) {
    case 'wrong-code':
      return 'errors.recovery_code_wrong';
    case 'missing-file':
      return 'errors.recovery_code_missing';
    case 'tampered':
      return 'errors.recovery_code_tampered';
    case 'unreadable':
      return 'errors.recovery_code_unreadable';
    case 'write-failed':
      return 'errors.recovery_code_rotate_failed';
    case 'password-refused':
    default:
      return 'errors.recovery_password_refused';
  }
};

export interface RecoveryResetResult {
  /** The code that replaced the one used. Shown once: the person has to write it down, because the used one stops working. */
  new_code: string;
  /** Where it was written, so the screen can say where to find it. */
  code_file: string;
  /** Whose password was changed - the Owner the installation recorded. */
  email: string;
}

/**
 * The reset. Every refusal a person can cause comes back as an `AppError` with a translated key; a machine fault (the file cannot be read, the new
 * code cannot be written) does too, but its sentence is the CLI's own, because it says something only the machine knows.
 */
export const resetWithRecoveryCode = async (
  // `codeFile` is the file the installer wrote; empty means the installation's own (`recoveryCodeFile()`), which is what the route passes. A case
  // points it at a temporary file instead, so the screen's reset can be proved without a clinic's machine.
  request: { code: string; password: string; email?: string; codeFile?: string },
  dependencies?: ResetDependencies,
  // The profile is a parameter the way `installationFacts` takes its capabilities: the route passes nothing and gets the running installation's,
  // and a case can ask what a hosted build answers without loading a second copy of the environment.
  profile: DeploymentProfile = env.DEPLOYMENT_PROFILE,
): Promise<RecoveryResetResult> => {
  assertLocalProfile('/api/v1/auth/recovery-code', profile);
  const deps = dependencies ?? (await defaultDependencies());
  const codeFile = request.codeFile ?? recoveryCodeFile();
  const outcome = await resetAdminPassword({ codeFile, code: request.code, password: request.password, email: request.email ?? '' }, deps);
  if (!outcome.ok) {
    // 500 for the two outcomes that are the machine's fault rather than the person's: nothing they type will change them, and the sentence says
    // which file to look at.
    const machineFault = outcome.refusal === 'unreadable' || outcome.refusal === 'write-failed';
    throw new AppError(machineFault ? 500 : 400, messageKeyFor(outcome), {
      reason: outcome.refusal ?? 'refused',
      message: outcome.message,
      code_file: codeFile,
    });
  }
  return { new_code: outcome.newCode ?? '', code_file: outcome.codeFile ?? codeFile, email: outcome.email ?? '' };
};
