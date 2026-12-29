import { NextFunction, Request, Response } from 'express';
import { errorResponse } from '../utils/response';
import { allowedWhileRecovered, readState, recoveryRefusal } from '../shared/installation-state/installation-state.repository';

/**
 * T039-01 (079 WP-05, spec §19.5 steps 11-12): a recovered installation is **frozen for writes**, everywhere.
 *
 * This is mounted on the app before every router, not inside `authenticate`, because the guard's value is that the copy cannot change: a
 * write that never reaches an authenticated router - a public signup, a provider webhook, a platform-console write - is still a write, and a
 * freeze that only stops the people who can see it is not a freeze. The three exceptions are listed in
 * `ALLOWED_WHILE_RECOVERED` with the reason for each; everything else answers 503 and says when the copy was armed.
 *
 * Reads are served, always: a clinic that can read its recovered data is worth more than one that cannot, and the writes are the part that
 * can damage a copy nobody has reconciled yet.
 */
export const freezeRecoveredInstallation = async (req: Request, res: Response, next: NextFunction) => {
  const state = await readState(); // never throws: a state that cannot be read comes back as `unknown`
  const refusal = recoveryRefusal(state, req.method);
  if (refusal === null) return next();
  if (allowedWhileRecovered(req.method, req.path)) return next();
  // The facts go twice on purpose (#1017): `error` is what a program reads, and only the last argument reaches the sentence a person reads.
  return errorResponse(
    res,
    refusal.status,
    refusal.message,
    {
      code: state.mode === 'unknown' ? 'recovery_state_unreadable' : 'recovery_mode',
      armed_at: state.armed_at?.toISOString() ?? null,
      reason: state.reason ?? null,
    },
    { at: state.armed_at?.toISOString() ?? '-', reason: state.reason ?? '-' },
  );
};
