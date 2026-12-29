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

/**
 * #1098: what `/health/ready` answers, as a rule rather than as three lines inside a route.
 *
 * Readiness is what the installer, the update's `ready` phase and anything else watching the machine uses to decide the clinic is usable, so it has to
 * agree with the write path: a machine that refuses writes is not ready, however healthy its database, Redis and documents folder are. A recovered (or
 * unreadable) installation is still preparing rather than broken, and it says so by naming itself in `failing` instead of leaving a person to discover
 * the difference from a save that fails.
 */
export const readinessVerdict = (state: InstallationState, failingDependencies: string[]): { ready: boolean; failing: string[] } => {
  if (state.mode === 'live') return { ready: failingDependencies.length === 0, failing: failingDependencies };
  return { ready: false, failing: [...failingDependencies, 'installation_state'] };
};

/** True when a token is older than the session epoch. A token with no `iat_ms` cannot be shown to be newer, so it is refused. */
export const epochRefuses = (iatMs: number | undefined, epoch: Date | null): boolean => {
  if (epoch === null) return false;
  if (iatMs === undefined || !Number.isFinite(iatMs)) return true;
  return iatMs < epoch.getTime();
};

/**
 * The only writes a recovered installation still accepts, each with the reason it has to, and what it actually writes - a list that claims
 * "reads only" about a row that lands in `audit_logs` is worse than no list, because the operator trusts it.
 *
 *   login   nothing can be read without a session, so this has to work. It writes: `users.last_login_at` and the membership's login stamp,
 *           and a `login` row in `audit_logs`.
 *   refresh the session sign-in opened is refreshed the same way. It writes Redis only - no table, no audit row.
 *   logout  refusing it would leave sessions alive on a frozen copy. It writes: a `logout` row in `audit_logs`.
 *
 * The two `audit_logs` rows are append-only and are part of the record of who looked at the recovered copy, which is why they are accepted
 * rather than treated as a hole in the freeze. Every other write - a public signup, a provider webhook, a platform-console change - is
 * refused: a freeze that stops the people who can see it while accepting rows from outside is not a freeze.
 */
export const ALLOWED_WHILE_RECOVERED: readonly { method: string; path: string }[] = [
  { method: 'POST', path: '/api/v1/auth/login' },
  { method: 'POST', path: '/api/v1/auth/refresh' },
  { method: 'POST', path: '/api/v1/auth/logout' },
];

/** True when this request is one of the few a recovered installation still answers with a write. */
export const allowedWhileRecovered = (method: string, requestPath: string): boolean =>
  ALLOWED_WHILE_RECOVERED.some((a) => a.method === method.toUpperCase() && requestPath === a.path);

/**
 * The roles that may not write the installation state, and the refusal for a CLI that finds itself on one.
 *
 * `db-roles.ts` takes INSERT, UPDATE and DELETE on `installation_states` away from both application roles, because an application that can lift
 * its own freeze has no freeze. The two CLIs that do write it - `recovery-arm` and `recovery-activate` - therefore have to connect as the
 * owner. Without this check they would fail at the write with a database permission error, during the one procedure an operator runs after
 * losing a machine; with it they say which connection to use instead.
 */
export const APPLICATION_ROLES: readonly string[] = ['clinic_app', 'clinic_bypass'];

export const ownerOnlyRefusal = (role: string, command: string): string | null =>
  APPLICATION_ROLES.includes(role)
    ? `${command}: this connection is the application role "${role}", which cannot write the installation state.\n` +
      `${command}: run it as the database owner - DATABASE_URL="$DATABASE_MIGRATION_URL" (docs/operations/recovery.md, "Activating the replacement").\n`
    : null;
