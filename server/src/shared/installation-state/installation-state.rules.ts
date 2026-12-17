/**
 * T039-01 (079 WP-05): the two rules a recovered installation lives by, as pure functions with no imports.
 *
 * They are separated from the repository on purpose: the negative cases (a write refused, an old token refused) have to be tested without a
 * database, a Redis connection or a Nest bootstrap, and a fence whose whole job is to refuse should be provable without one. The repository
 * imports and re-exports them, so callers see one module. The wiring is in `middleware/auth.middleware.ts`, next to the per-user revocation
 * it mirrors - one read of the installation state per request serves both rules.
 */

/**
 * `unknown` is not a fourth kind of installation: it is what the guard sees when the state cannot be read at all (a missing migration, an
 * unreachable database). It is treated as recovered for writes, because a guard that cannot see its subject must not report that writing is
 * fine (#206) - and because a write cannot succeed without the database anyway, so refusing costs nothing that was not already lost.
 */
export type InstallationMode = 'live' | 'recovered' | 'unknown';

export interface InstallationState {
  mode: InstallationMode;
  armed_at: Date | null;
  session_epoch: Date | null;
  operator: string | null;
  reason: string | null;
  activated_at: Date | null;
  activated_by: string | null;
  activation_reason: string | null;
}

export const LIVE: InstallationState = {
  mode: 'live', armed_at: null, session_epoch: null, operator: null, reason: null,
  activated_at: null, activated_by: null, activation_reason: null,
};

const READ_METHODS = ['GET', 'HEAD', 'OPTIONS'];

/** True when the method writes. Everything that is not a read is treated as a write: an unknown verb is not a licence to mutate. */
export const isWrite = (method: string): boolean => !READ_METHODS.includes(method.toUpperCase());

/**
 * The refusal for a request, or null. A recovered installation answers reads and refuses writes with `errors.recovery_mode`; the message
 * names the activation step, because a 503 that does not say what to do is the failure mode this whole task exists to avoid.
 */
export const recoveryRefusal = (state: InstallationState, method: string): { status: number; message: string } | null => {
  if (!isWrite(method)) return null;
  if (state.mode === 'recovered') return { status: 503, message: 'errors.recovery_mode' };
  if (state.mode === 'unknown') return { status: 503, message: 'errors.recovery_state_unreadable' };
  return null;
};

/** True when a token is older than the session epoch. A token with no `iat_ms` cannot be shown to be newer, so it is refused. */
export const epochRefuses = (iatMs: number | undefined, epoch: Date | null): boolean => {
  if (epoch === null) return false;
  if (iatMs === undefined || !Number.isFinite(iatMs)) return true;
  return iatMs < epoch.getTime();
};

/**
 * The only writes a recovered installation still accepts, each for a stated reason. Everything else is frozen: a public signup or a provider
 * webhook landing in a database that is supposed to be frozen is a write nobody's manifest comparison expects, and a freeze that stops the
 * people who can see it while accepting rows from outside is not a freeze.
 *
 *   login   an operator has to be able to sign in and look at the recovered copy (and at what it says about itself)
 *   refresh the session that sign-in opened is refreshed the same way, and a refresh writes only Redis
 *   logout  ending a session writes nothing the manifest compares, and refusing it would leave sessions alive on a frozen copy
 */
export const ALLOWED_WHILE_RECOVERED: readonly { method: string; path: string }[] = [
  { method: 'POST', path: '/api/v1/auth/login' },
  { method: 'POST', path: '/api/v1/auth/refresh' },
  { method: 'POST', path: '/api/v1/auth/logout' },
];

/** True when this request is one of the few a recovered installation still answers with a write. */
export const allowedWhileRecovered = (method: string, requestPath: string): boolean =>
  ALLOWED_WHILE_RECOVERED.some((a) => a.method === method.toUpperCase() && requestPath === a.path);
