# Clinic realm contract changes (031)

## Staff invitations (Users Write, §6 rule 25)

`POST /api/v1/users/invitations`

```json
{ "first_name": "Rana", "last_name": "Saleh", "email": "rana@clinic.com", "role_ids": ["…"], "is_provider": false }
```

- 201 → the user (status `invited`); the e-mail carries `${CLIENT_URL}/invite?token=…` in the clinic's language.
- 409 `errors.email_taken` when any user has the e-mail; 403 `plan_limit_reached` (users / providers) as for creation.
  *(amended 2026-11-06, DOC-02: since 035 `email_taken` applies only to a member of this clinic, `server/src/modules/user/user.service.ts:169`; a person with an account elsewhere becomes a pending membership accepted by signing in, `user.service.ts:168-181`, MVP §6 rule 32.)*
- Audit: `create` of the user with description `invite`.

`POST /api/v1/users/:id/invitation` → 200 `{ status: "sent" }`; 409 `errors.not_invited` unless the user is `invited`.
Audit description `invite_resend`.

Deactivating an invited user (`PUT /users/:id { status: 'inactive' }`) kills its link.

`POST /api/v1/auth/login` refuses `invited` like `inactive` (`errors.account_inactive`).

## Onboarding (Organization Read — Owner, Admin; §26 G22)

`GET /api/v1/onboarding` →

```json
{ "hidden": false, "signup_at": "…", "first_appointment_at": null, "minutes_to_first_appointment": null,
  "items": [ { "key": "profile", "done": false, "required": true, "path": "/admin/org" }, … ] }
```

Item keys in order: `profile`, `hours`, `rooms`, `services`, `staff`, `billing`, `messaging` (required: false),
`first_patient`, `first_appointment`.

`POST /api/v1/onboarding/hide` → 200 `{ hidden: true }`; 409 `errors.onboarding_incomplete` while a required item is open.
Audit: `update` of the organisation (description `onboarding_hidden`).

## Platform funnel (§26 G12, G20)

`GET /api/v1/platform/funnel` gains `visitor_steps: [{ step, sessions }]` (`visit`, `engaged`, `specialty_chosen`,
`fit_shown`, `demand_captured`, `proof`, `intent`) for the period and language filter, and `minutes_to_first_appointment`
(median over clinics created by sign-up in the period).
