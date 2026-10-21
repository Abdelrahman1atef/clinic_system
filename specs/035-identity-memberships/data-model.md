# Data model: Identity and Memberships (035)

## identities (new, platform-level, RLS-exempt)

| Column | Type | Rules |
|---|---|---|
| id | UUID PK | = id of the membership that created it (R2) |
| email | VARCHAR(255) | stored lower-cased; unique index on `lower(email)` |
| password_hash | VARCHAR(255) NULL | null while only invited (no password yet) |
| totp_secret | JSONB NULL | sealed, AAD `user:<id>:totp` (unchanged by R2) |
| totp_last_step | BIGINT NULL | replay guard |
| recovery_codes | JSONB NULL | hashed |
| mfa_enrolled_at | TIMESTAMPTZ NULL | |
| status | ENUM IdentityStatus (`ACTIVE`, `INACTIVE`) | inactive = every membership blocked (anonymised / platform action) |
| last_membership_id | UUID NULL | plain column (no FK — a membership may be deleted); R5 last used |
| last_login_at | TIMESTAMPTZ NULL | |
| anonymised_at | TIMESTAMPTZ NULL | set when the last membership's clinic is deleted (R9) |
| created_at / updated_at | TIMESTAMPTZ | |

Indexes: `identities_email_lower_key` UNIQUE (lower(email)).
Access: `modules/identity/identity.repository.ts` (bypass client; allow-listed in tests/architecture/bypass-usage.test.ts)
and `modules/auth/auth.repository.ts`. Not in `shared/tenant-tables.ts` (no organization_id) and not exported (034).

## users (= memberships; existing table)

| Change | Detail |
|---|---|
| + identity_id | UUID NOT NULL DEFAULT gen_random_uuid(), FK → identities(id) ON DELETE RESTRICT; BEFORE INSERT trigger `users_identity_fill` (SECURITY DEFINER): no identity with that id → identity_id := id and the identity is created from the row (research R13) |
| − unique(email) | dropped (`-- rollback-safe:` note) |
| + unique (organization_id, identity_id) | one membership per person per clinic |
| + unique (organization_id, email) | the copy stays unique inside a clinic (e-mails are stored lower case); Prisma compound key `organization_id_email` |
| email | kept as a synchronised copy of identities.email (display, exports, search) |
| password_hash, totp_*, recovery_codes, mfa_enrolled_at | kept but no longer read or written (dropped by a later clean-up migration) |

Membership states (existing `UserStatus`): `invited` → `active` ⇄ `inactive`; soft delete unchanged. A membership opens
only when its status is active, its organisation can be signed in to (027/034 statuses) and the identity is active.

## Redis keys (new)

| Key | TTL | Value |
|---|---|---|
| `auth:choose:<sha256(token)>` | 5 min | `{ identity_id, user_ids[], factor_proven, origin }`, single use (GETDEL) |
| `login:fail:<identity_id>`, `login:lock:<identity_id>` | existing window | lock-out moves from the user id to the identity id (same value for every existing person — R2) |
| `auth:revoked-before:<user_id>` | unchanged | `revokeIdentity` writes it for every membership |

## Audit actions (clinic audit log, entity `user`)

| Action | When |
|---|---|
| `auth.login` (method `password` + `chosen: true`) | a membership opened through the chooser |
| `auth.switch_out` / `auth.switch_in` | the two sides of a switch, each in its own clinic |
| `user.invitation_accept` (existing identity) | a pending membership accepted by signing in |
| `user.sign_in_email` | the person changed the sign-in e-mail (each clinic of the person) |
| `user.factor_reset` (impersonator = platform admin) | the platform owner reset a shared factor (each clinic) |

Platform audit: `identity.factor_reset` (console).

## Migration `20261022100000_identity_memberships`

1. CREATE TYPE / TABLE identities.
2. INSERT INTO identities (id, email, password_hash, totp_secret, totp_last_step, recovery_codes, mfa_enrolled_at,
   status, last_login_at, created_at, updated_at) SELECT id, lower(email), … FROM users (soft-deleted rows included,
   status INACTIVE when the user is deleted or inactive).
3. ALTER TABLE users ADD identity_id; UPDATE users SET identity_id = id; SET NOT NULL; FK; new uniques; DROP the old
   email unique.
4. Pre-condition (checked by `identity-check` before deploy): no two users share lower(email) today (the global
   unique already guarantees it; the check guards case variants).

Rollback (`prisma/rollback/20261022100000_identity_memberships.sql`): restore unique(email) (fails loudly if a second
membership of the same e-mail was created after deploy — the rollback guide says to remove it first), drop the new
uniques, FK and column, drop identities and its type. Tested by `tests/migrations/identity-rollback.test.ts`.
