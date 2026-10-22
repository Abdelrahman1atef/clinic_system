# Research: Identity and Memberships (035)

## R1 — Where the person lives: a new `identities` table; `users` stay the memberships

- **Decision**: add `identities`; keep `users` as the membership table — every reference (audit_logs.user_id, created_by
  columns, provider links, roles, sessions, preferences, support sessions) keeps pointing at the same row.
  `users.identity_id` NOT NULL FK → identities (RESTRICT).
- **Rationale**: SaaS architecture §4.2 / ADR-004 (D17): reusing user ids as membership ids avoids rewriting hundreds of
  foreign keys. Renaming `users` → `memberships` would touch every repository for no behavioural gain.
- **Alternatives**: rename to `memberships` (huge diff, no gain); a join table only (keeps the password per row and does
  not give one password per person).

## R2 — Identity id = the id of the membership that created it

- **Decision**: the migration inserts identities with `id = users.id`; new identities take the id of their first
  membership.
- **Rationale**: the clinic second-factor secret is sealed with additional authenticated data bound to the user id
  (028 secret-box). Keeping the same id keeps every sealed secret valid without a re-wrap and keeps `rewrap-secrets`
  simple (it now walks identities).

## R3 — No row-level security on `identities`

- **Decision**: `identities` is platform-level (no organisation): exempt from row-level security (like pending_signups,
  site_events), read and written only through the audited bypass client from `modules/identity/identity.repository.ts`
  and `modules/auth/auth.repository.ts` (allow-listed in tests/architecture/bypass-usage.test.ts); never exported (034)
  and not in `shared/tenant-tables.ts` (no organisation column).
- **Rationale**: sign-in looks the person up before any organisation is known; a person spans organisations.

## R4 — E-mail uniqueness and the copy on memberships

- **Decision**: the identity e-mail is unique in lower case; `users.email` stays a synchronised copy, unique per
  organisation (`(organization_id, lower(email))`), the global unique dropped (`-- rollback-safe:` note for
  check-migration-safety). Sign-in, forgot-password and invitation look-ups read the identity only.
- **Rationale**: dozens of screens, exports and searches show `users.email`; a copy avoids touching them. Sign-in moving
  to identities enforces the architecture rule "never read users.email to find a tenant".

## R5 — Choosing and switching (Slack / Notion / Google Workspace pattern)

- **Decision**: after the identity is proven: the only openable membership; else the membership of the address's
  organisation (034 host); else the last-used one if still openable; else a chooser. *Switch clinic* in the account menu
  opens another membership with a new token pair; the refresh token of this browser is revoked; the choice becomes
  last-used.
- **Rationale**: one click for the common case (a doctor in two clinics usually returns to the last one), never a
  cross-clinic token; a session is always for exactly one membership (constitution 1.3.0 isolation).
- **Selection token**: `{ choose: { token, memberships } }` — 32 random bytes, stored hashed in Redis for 5 minutes
  with `{ identity_id, user_ids, factor_proven, origin }`, consumed with GETDEL; `POST /auth/choose { token, user_id }`
  runs the existing membership sign-in path (factor rule per membership role, hand-over when the clinic has its own
  address and the request came from elsewhere).

## R6 — One password, one factor, one lock-out; who resets a shared factor

- **Decision**: password, factor and lock-out on the identity; `revokeIdentity` ends every membership's sessions on a
  password change or reset (writes each membership's revoked-before key). Factor challenge rules stay per membership
  role (rule 22). A clinic Owner resets a member's factor only when the identity has no other membership (409
  `errors.factor_shared` otherwise); the platform owner resets a shared factor from the console (step-up, reason).
- **Rationale**: one clinic must not be able to weaken a person's protection in another clinic (cross-tenant effect);
  NIST SP 800-63B and OWASP ASVS V2 treat authenticator reset as an identity-level recovery that needs strong proof.
- **Factor proven within a sign-in**: the chooser carries `factor_proven` (the factor was asked before the chooser); a
  switch asks the factor when the target membership requires it and the current session's sign-in did not include it
  (the session records the method, as 028 records `method` on the sign-in audit entry).

## R7 — Invitations of a known e-mail

- **Decision**: a pending membership (`status invited`, `identity_id` set, holding a seat as 031 invitations do) and an
  e-mail "sign in to accept"; acceptance `POST /api/public/invitations/accept { token, password }` verifies the existing
  password (lock-out counted, attempt slot first — audit AUD-22) and, when the identity has a factor, answers
  `{ challenge }`, the factor step then activates the membership and signs in. `GET /api/public/invitations/:token`
  (rate-limited) returns `{ organization, existing_account }` so the page shows the right form. Tokens stay single use
  (audit P3).
- **Alternatives**: auto-attaching without the person's consent (rejected — a clinic could add anyone); asking the
  person to set a second password (rejected — two passwords for one identity).

## R8 — Migration, check tool, rollback

- **Decision**: one migration (create table, copy, set identity_id, constraints) plus a check CLI
  `node dist/cli/identity-check.js [--json]` (counts, e-mails that differ only by case, orphans) run before and after; a
  rollback SQL in `prisma/rollback/<migration>.sql` replayed by `tests/migrations/identity-rollback.test.ts`. The old
  sign-in columns on `users` stay (unread) until a later clean-up; writes stop at once.
- **Rationale**: reversible deploy; check-migration-safety.mjs needs a `-- rollback-safe:` note for the dropped unique.
- **Case variants**: the 029 audit made e-mails lower case at write; the check still reports any `lower(email)` clash
  and the migration stops (RAISE) rather than merging two people.

## R9 — 034 interplay

- Hand-over: on a clinic address where the identity has a membership, that membership opens (no hand-over); otherwise
  the hand-over goes to the membership chosen by R5.
- Deletion: anonymising a deleted clinic's memberships anonymises the identity only when no other membership remains.
- Export: identities are not clinic data; the `users` export already drops the secret columns.

## R10 — Sessions and tokens stay per membership

- **Decision**: the access token's subject stays the membership (user) id; the refresh session key stays per membership;
  revocation keys stay per membership (`auth:revoked-before:<user>`), `revokeIdentity` loops over the identity's
  memberships. Tokens issued before the migration keep working (same subject).
- **Rationale**: no change to authenticate middleware, RLS context or audit actor; isolation stays by construction.

## R11 — Lock-out keys move to the identity

- **Decision**: failed-attempt counters and attempt slots key by identity id (unknown e-mails keep the existing
  e-mail-hash key so timing and enumeration behaviour do not change).
- **Rationale**: per-person lock-out (rule 31) without a new enumeration signal.

## R13 — Every existing creation path keeps working: the identity is made by the database

- **Context (code survey 2026-10-22)**: staff rows are created in many places with `email` + `password_hash` — the
  user service, invitations, `provisionTenant`, bootstrap and demo-clinic CLIs, `scripts/seed.ts`,
  `seed-report-demo.ts`, `perf-data.ts`, and about 60 test files through `prisma.user.create`.
- **Decision**: `users.identity_id` has a column default (`gen_random_uuid()`, so Prisma treats it as optional on
  create) and a `BEFORE INSERT` trigger: when no identity has `NEW.identity_id`, it sets `NEW.identity_id := NEW.id` and
  inserts the identity (id = NEW.id, lower(email), password_hash, factor columns, status from the row) — so every path
  that creates a staff row the old way gets its person automatically and R2 holds for new rows. A path that adds a
  membership to an existing person passes that identity's id; the trigger leaves it alone. An e-mail that already has an
  identity makes the identity insert fail (unique) and therefore the staff insert — the global "one person per e-mail"
  guard stays at the database even for old code paths.
- **Privileges**: the trigger function is `SECURITY DEFINER` (owner role); `identities` is `REVOKE ALL` from
  `clinic_app` and granted to `clinic_bypass` only — the application client cannot read a password hash or factor
  secret even by mistake (stronger than an RLS policy for a table with no organisation).
- **Rationale**: no churn in 60 tests and the scripts, and no path can create a staff row without a person.
- **Alternatives**: making `identity_id` required in Prisma (every creation site and test fixture changes); declaring it
  optional in Prisma while NOT NULL in the database (migration drift, refused by the CI drift check).

## R14 — Look-ups that rely on the global e-mail unique

- `user.upsert({ where: { email } })` (seed, seed-report-demo, perf-data) and `auth.repository.updatePasswordByEmail`
  need `email` to be unique. Decision: `@@unique([organization_id, email])` on users (e-mails are stored lower case since
  the audit, AUD-email-case), scripts upsert by `organization_id_email`; `updatePasswordByEmail` and the uncalled
  `resetUserPassword` are removed (password writes go through the identity).
- `user.repository.findByEmail` runs under row-level security (clinic only); it stays for "already a member of this
  clinic" (409 `errors.email_taken`), and a new identity look-up gives "a person with this e-mail exists" (409
  `errors.identity_exists`, offer *Invite*).

## R15 — 034 gaps closed on the way

- `tenant-deletion.repository.anonymiseUser` left `totp_last_step` and `mfa_enrolled_at`, and the export kept
  `totp_last_step` / `mfa_enrolled_at` on `users`: the identity now holds the factor; anonymising a membership clears the
  copied columns and, when it was the identity's last membership, anonymises the identity (e-mail
  `deleted+<id>@deleted.invalid`, hash and factor cleared, status inactive). The export's excluded columns for `User`
  gain `totp_last_step`.

## R12 — Console staff search by person

- **Decision**: `GET /platform/staff?email=` groups by identity: `{ identity: { id, email, factor }, memberships: [{
  organization, user_id, roles, status }] }`; `POST /platform/identities/:id/factor/reset` (step-up, reason) for a
  shared factor; recorded in the platform audit and each clinic's audit (system actor, platform admin as impersonator,
  like 027 support actions).
