/**
 * 079 (#531): the reset an administrator runs at the machine, with the installation's own recovery code.
 *
 * The whole path, in one place, so the rules cannot drift from the tool that enforces them:
 *
 *   1. the code file is read from `Configuration\recovery-code.txt` (or wherever the operator points it);
 *   2. the code typed at the prompt is checked against it - a file whose halves disagree is refused before the code is even compared, because an
 *      edited file is the one way to make this grant a reset to somebody who never had the code;
 *   3. the Owner's password is set through `runSetPassword`, the same function the installer's `--set-password` uses, so the password rules, the
 *      revoked sessions and the per-clinic audit row are the ones the product already has;
 *   4. **the code is rotated**: a new one is written to the same file and printed, because a code that survives its use is a code that anyone who
 *      ever read the install summary still holds - the summary is printed, photographed and left in a drawer, which is the whole point of it.
 *
 * Every attempt is audited: a refusal with `outcome: refused` (or `failed` when the machine itself was the problem) and a success with
 * `outcome: success` and the fact that a rotation happened. The audit row never carries the code, the password, or enough of either to shorten a
 * search - only the code's fingerprint, which is a hash of the hash.
 */
import fs from 'fs';
import path from 'path';

import { createRecoveryCode, parseRecoveryCodeFile, recoveryCodeFingerprint, verifyRecoveryCode, type RecoveryCodeFile } from './recovery-code';

/** Why a reset did not happen. Each one sends the person somewhere different, so they are separate values rather than one message. */
export type ResetRefusal = 'missing-file' | 'unreadable' | 'tampered' | 'wrong-code' | 'password-refused' | 'write-failed';

export interface ResetOutcome {
  ok: boolean;
  /** The reason, for a refusal. */
  refusal?: ResetRefusal;
  /** The sentence a person reads: the same text the console prints. */
  message: string;
  /** On success: the code that replaced the one used, and where it was written. */
  newCode?: string;
  codeFile?: string;
  /** The rotated code's fingerprint, for the audit row. Never the code. */
  fingerprint?: string;
  email?: string;
}

export interface ResetRequest {
  /** The file the installation wrote at install time. */
  codeFile: string;
  /** What the operator typed. Normalised before it is compared, so case, spaces and dashes do not decide it. */
  code: string;
  /** The new password, already read from a file or a hidden prompt. Never logged. */
  password: string;
  /** The Owner's e-mail. Empty means "the one the install wrote into the code file", which is the ordinary case. */
  email: string;
  now?: () => Date;
}

export interface ResetDependencies {
  /** `runSetPassword` from `cli/bootstrap`: the password rules, the revoked sessions and the per-clinic audit row all live there. */
  setPassword: (email: string, password: string) => Promise<unknown>;
  /** A `platform_audit_logs` row. Injected so a test can read it without a database, and so the refusal path cannot fail because the write did. */
  audit: (entry: { action: string; outcome: 'success' | 'refused' | 'failed'; reason?: string; changes?: Record<string, unknown> }) => Promise<void>;
}

const ACTION = 'recovery.admin_reset';

const auditSafely = async (deps: ResetDependencies, entry: Parameters<ResetDependencies['audit']>[0]): Promise<void> => {
  // A refusal must still be printed when the audit write fails: the person standing at the machine needs the sentence more than the log does. The
  // failure is reported on stderr so it is not silent, and the refusal is not turned into a different fault.
  try {
    await deps.audit(entry);
  } catch (error) {
    process.stderr.write(`the attempt could not be recorded in the platform audit log: ${(error as Error).message}\n`);
  }
};

const writeAtomically = (file: string, contents: string): void => {
  const directory = path.dirname(file);
  if (!fs.existsSync(directory)) fs.mkdirSync(directory, { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, contents, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temporary, file);
};

const refuse = async (deps: ResetDependencies, refusal: ResetRefusal, message: string): Promise<ResetOutcome> => {
  const machineFault = refusal === 'write-failed' || refusal === 'unreadable';
  await auditSafely(deps, { action: ACTION, outcome: machineFault ? 'failed' : 'refused', reason: refusal });
  return { ok: false, refusal, message };
};

/**
 * The reset itself. Returns rather than throws for every refusal a person can cause, so the caller has one shape to print; a fault it cannot
 * classify is a `failed` outcome and still returns.
 */
export const resetAdminPassword = async (request: ResetRequest, deps: ResetDependencies): Promise<ResetOutcome> => {
  const now = request.now ?? (() => new Date());

  if (!fs.existsSync(request.codeFile)) {
    return refuse(
      deps,
      'missing-file',
      `there is no recovery code file at ${request.codeFile}: this installation was made without one, and the way back in is a restore from backup`,
    );
  }

  // Read apart from being parsed: a file this account may not open has not been edited by anybody, and the code that was typed may well be the right one.
  let text: string;
  try {
    text = fs.readFileSync(request.codeFile, 'utf8');
  } catch (error) {
    return refuse(
      deps,
      'unreadable',
      `the recovery code file at ${request.codeFile} is there but could not be read (${(error as NodeJS.ErrnoException).code ?? 'unknown'}): the code you typed was not checked, and nothing was changed`,
    );
  }

  let file: RecoveryCodeFile;
  try {
    file = parseRecoveryCodeFile(text);
  } catch (error) {
    return refuse(deps, 'tampered', (error as Error).message);
  }

  if (!verifyRecoveryCode(file, request.code)) {
    // The same sentence for a wrong code and for a file that is not this installation's: telling them apart would say which half to keep guessing.
    return refuse(deps, 'wrong-code', 'that is not the recovery code for this installation');
  }

  // Whose password: the one the installation recorded, unless the operator named another. A reset that guesses would change the wrong account's
  // password, which on a single-Owner machine is the only account that matters.
  const email = request.email.trim() === '' ? (file.owner_email ?? '') : request.email.trim();
  if (email === '') {
    return refuse(deps, 'password-refused', 'the code file does not say whose password this is, and the Owner e-mail was not given: run this again with the Owner\'s e-mail');
  }

  try {
    await deps.setPassword(email, request.password);
  } catch (error) {
    return refuse(deps, 'password-refused', (error as Error).message);
  }

  // Rotated only now: the password is set, so the code that opened the door is spent. A rotation before the reset would leave a clinic holding a new
  // code and an unchanged password if `setPassword` refused.
  // The new file carries the same installation and the same Owner: rotating the code must not lose the two facts the next reset needs.
  const made = createRecoveryCode(file.installation_id, now(), file.owner_email ?? null);
  let rotated: RecoveryCodeFile;
  try {
    writeAtomically(request.codeFile, made.json);
    // Read back what is on the disk rather than trusting the write: the fingerprint in the audit row has to be the code the file actually holds.
    rotated = parseRecoveryCodeFile(fs.readFileSync(request.codeFile, 'utf8'));
  } catch (error) {
    // The password IS changed at this point, and saying otherwise would send the operator to try the old one. **The used code must not keep working**,
    // so the file that still holds it is removed: a clinic with no code is back to the backup restore, which is the documented fallback, while a clinic
    // with a spent code that still works is a backdoor nobody would ever look for.
    let removed = false;
    try {
      fs.rmSync(request.codeFile, { force: true });
      removed = true;
    } catch {
      removed = false;
    }
    const where = removed
      ? `the file has been removed, so the code you just used cannot be used again`
      : `the file could not be removed either - delete ${request.codeFile} by hand, because the code it holds has been spent`;
    return refuse(
      deps,
      'write-failed',
      `the password was changed, but the new recovery code could not be written to ${request.codeFile}: ${(error as Error).message}. ${where}. The way back in now is a restore from backup`,
    );
  }

  const fingerprint = recoveryCodeFingerprint(rotated);
  await auditSafely(deps, { action: ACTION, outcome: 'success', changes: { rotated: true, code_fingerprint: fingerprint } });

  return {
    ok: true,
    message: 'the password was changed and a new recovery code was written',
    newCode: made.display,
    codeFile: request.codeFile,
    fingerprint,
    email,
  };
};
