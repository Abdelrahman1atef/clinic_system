# Contract: identity sign-in, choosing and switching (035)

All under `/api/v1/auth` (clinic realm). Envelope as everywhere (`utils/response.ts`). Routers `caseSensitive: true`
(audit AUD-01). Writes that end or open a session keep `requireSameSiteRequest` where the existing routes have it.

## POST /auth/login (changed)

Request unchanged `{ email, password }`. The password is checked against the identity (attempt slot taken first —
audit AUD-22; lock-out on the identity).

| Case | Answer |
|---|---|
| one openable membership | as today: session / `challenge` (factor per membership role) / `handoff` (034, foreign host) |
| the host belongs to a clinic where the identity has an openable membership | that membership opens (no hand-over) |
| several, last-used still openable | the last-used membership opens; the answer carries `memberships_count` so the client offers *Switch clinic* |
| several, no usable last-used | 200 `{ choose: { token, memberships: [{ user_id, organization: { name, name_ar, logo_url }, roles: [slug] }] } }`, no cookie |
| none openable (all inactive / clinics cancelled-not-Owner / deleted) | 403 as today (`account_inactive` / `organization_*`) |

## POST /auth/choose (new, public, rate-limited like login, same-site guard)

`{ token, user_id }` → GETDEL the selection; `user_id` must be in its list and still openable → the existing
sign-in path for that membership (session, `challenge` or `handoff`). Errors: 400 `invalid_choice` (unknown / used /
expired token, user not offered), 403 membership no longer openable. Audited `auth.login` in the chosen clinic
(method `password`, `chosen: true`).

## GET /auth/memberships (new, authenticated)

`200 [{ user_id, organization: { id, name, name_ar, logo_url, slug }, roles, current: boolean }]` — only the caller's
identity's openable memberships. Support sessions: only the current one.

## POST /auth/switch (new, authenticated, same-site guard)

`{ user_id }` — another membership of the same identity, openable. Revokes the current refresh token (this browser
only), then the existing sign-in path for the target (a factor challenge if the target role requires one and this
identity has not proven it within this sign-in — rule: the factor is per identity, so a proven factor in the last
10 minutes counts). Answer like login (session / `challenge` / `handoff` when the target clinic has its own address).
Refused during a support session (403 `support_session_read_only`). Audited in both clinics (`auth.switch_out`,
`auth.switch_in`).

## Password, factor, lock-out

- `POST /auth/change-password`, reset, set-password: write the identity; `revokeIdentity` (every membership).
- MFA routes (028): the factor lives on the identity; enrol once, valid in every clinic; recovery codes per identity.
- `POST /users/:id/factor/reset` by an Owner (028; §6 rule 26) resets the identity's factor only when the identity has
  a single membership; otherwise 409 `errors.factor_shared` (the platform owner resets it from the console —
  `POST /platform/identities/:id/factor/reset`, step-up, `{ reason }`; staff search by person).

## Invitations (`POST /api/public/invitations/accept`, changed)

| Invitee | Request | Effect |
|---|---|---|
| new e-mail | `{ token, password }` (as today) | identity + membership created active |
| known identity | `{ token, password }` = the existing password | lock-out counted; factor challenge first when the identity has one (`{ challenge }` then `POST /auth/mfa/verify`); membership turns active |

`GET /api/public/invitations/:token` (new, rate-limited) → `{ organization: { name, name_ar }, existing_account: boolean }`
so the page shows *Sign in to join* or *Set your password*. Token spent once (audit P3).

## Staff (`/users`, changed)

- Create with an e-mail that has an identity → 409 `identity_exists` (offer *Invite*).
- E-mail change → only when the identity has no other membership; else 409 `email_shared`. Updates identity + copy.
