import prisma from '../../config/db';
import { bypassDb } from '../../config/db-bypass';
import type { GraceRecord, RefreshSession } from './auth.constants';
import { sessionStore } from './session-store';

// ---- PostgreSQL ------------------------------------------------------------------------------

// 028: sign-in, refresh and reset look a user up before any organisation is known — the audited bypass client
// (tests/architecture/bypass-usage.test.ts allow-lists this file). The caller continues inside `runAsOrganization`.
// 035 (§6 rule 28): a person is found by e-mail through the identity module; a membership (this row) by id.
export const findUserById = (id: string) => bypassDb.user.findUnique({ where: { id } });

/** 021 US17: what the top bar shows without a logo — the organisation's name (any member, no Organization Read). */
export const findOrganizationBrief = (id: string) =>
  prisma.organization.findUnique({ where: { id }, select: { id: true, name: true, name_ar: true, address: true, address_ar: true, phone: true, payment_instructions: true, payment_instructions_ar: true, voice_dictation_enabled: true, mfa_required_for_all: true, currency: true, tax_id: true, trial_ends_at: true, status_cause: true, plan: { select: { id: true, code: true, name: true, name_ar: true } } } });

/** 021 US16: the user's default room as *My card* names it (any member reads their own). */
export const findRoomBrief = (id: string) => prisma.room.findUnique({ where: { id }, select: { id: true, name: true } });

export const updateLastLogin =(id: string) => bypassDb.user.update({ where: { id }, data: { last_login_at: new Date() } });

// ---- Sessions: the store behind the seam (079) -------------------------------------------------
// Everything below was a Redis call written in this file. Each is now one call to `sessionStore()`, which is Redis in the hosted profile and the clinic's own
// database in the local one (SESSION_STORE=postgres). The signatures did not change, so no caller moved - and the atomicity that matters lives inside the store,
// not here: consuming a refresh token is one step in both implementations, never a read followed by a write.

export const saveRefreshToken = (token: string, session: RefreshSession, armIdle = true): Promise<void> =>
  sessionStore().saveRefreshToken(token, session, armIdle);

/**
 * Reads and deletes the session for this token, and marks it rotated and spent in the same step. A second caller gets null; two callers at the same instant get
 * exactly one session between them.
 */
export const consumeRefreshToken = (token: string): Promise<RefreshSession | null> => sessionStore().consumeRefreshToken(token);

/** The grace record for a token presented again within the rotation window, or `null`. */
export const findGrace = (token: string): Promise<GraceRecord | null> => sessionStore().findGrace(token);

/** The user id a spent (rotated, grace expired) token belonged to - reuse detection - or `null`. */
export const findUsedBy = (token: string): Promise<string | null> => sessionStore().findUsedBy(token);

export const revokeRefreshToken = (token: string): Promise<boolean> => sessionStore().revokeRefreshToken(token);

/** Reads (without consuming) the session of a cookie token - used by logout, which must not rotate it. */
export const peekRefreshToken = (token: string): Promise<RefreshSession | null> => sessionStore().peekRefreshToken(token);

export const revokeAllRefreshTokens = (userId: string): Promise<number> => sessionStore().revokeAllRefreshTokens(userId);

export const countRefreshTokens = (userId: string): Promise<number> => sessionStore().countRefreshTokens(userId);

// ---- Immediate access-token revocation (026 R6) ------------------------------------------------

/** Every access token issued before this moment is refused on its next use. */
export const markRevokedBefore = (userId: string): Promise<void> => sessionStore().markRevokedBefore(userId);

/** The epoch-ms set by `markRevokedBefore`, or `null` when nothing has revoked this user's tokens recently. */
export const revokedBefore = (userId: string): Promise<number | null> => sessionStore().revokedBefore(userId);

// ---- Lockout (spec §6 rule 8) -------------------------------------------------------------------
// 035 (§6 rule 31, research R11): keyed by the person (identity id) - a lock-out holds in every clinic of the person. For every person who existed before 035
// the identity id is their user id, so existing counters keep their meaning.

/**
 * Takes an attempt slot and returns the new count for the window. Audit 2026-10-19 (AUD-22): sign-in takes this *before* checking a password or code, so parallel
 * guesses past the limit are refused unchecked; a right guess gives the slot back with `releaseLoginAttempt`.
 */
export const recordLoginFailure = (userId: string): Promise<number> => sessionStore().recordLoginFailure(userId);

export const releaseLoginAttempt = (userId: string): Promise<void> => sessionStore().releaseLoginAttempt(userId);

export const lockAccount = (userId: string): Promise<void> => sessionStore().lockAccount(userId);

/** Remaining lock time in seconds, or 0 when not locked. */
export const lockRemainingSeconds = (userId: string): Promise<number> => sessionStore().lockRemainingSeconds(userId);

export const clearLoginFailures = (userId: string): Promise<void> => sessionStore().clearLoginFailures(userId);

// ---- Password reset (026 R3: hashed, like refresh tokens) ---------------------------------------

export const saveResetToken = (token: string, userId: string): Promise<void> => sessionStore().saveResetToken(token, userId);

/** Single use: read and delete in one step. */
export const consumeResetToken = (token: string): Promise<string | null> => sessionStore().consumeResetToken(token);

// SEC-05 (finish plan D1): the marker of a live clinic session - it expires after an hour without a real request.
export const touchIdle = (sid: string): Promise<boolean> => sessionStore().touchIdle(sid);

export const hasIdle = (sid: string): Promise<boolean> => sessionStore().hasIdle(sid);

export const endIdle = (sid: string): Promise<void> => sessionStore().endIdle(sid);
