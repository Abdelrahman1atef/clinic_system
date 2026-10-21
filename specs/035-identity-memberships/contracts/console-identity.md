# Contract: console — people across clinics (035)

Under `/api/v1/platform` (platform realm, platform JWT, allowed-address list). Both routes go into
`tests/platform/routes.fixture.ts` and the platform matrix; the reset into the platform audit registry.

## GET /platform/staff?email= (changed)

Permission as today (`staff:read`). One row per person:

```json
{
  "identity": { "id": "…", "email": "yara@example.com", "factor": true, "status": "active", "last_login_at": "…" },
  "memberships": [
    { "user_id": "…", "organization": { "id": "…", "name": "Smile Dental", "status": "active" }, "roles": ["doctor"], "status": "active" },
    { "user_id": "…", "organization": { "id": "…", "name": "Bright Clinic", "status": "active" }, "roles": ["doctor"], "status": "invited" }
  ]
}
```

The per-membership actions (reset link, unlock, revoke sessions — 027) keep their routes; *unlock* clears the identity's
lock-out (it is per person now) and says so.

## POST /platform/identities/:id/factor/reset (new)

`staff:factor_reset` (the permission of the existing per-membership reset, which now refuses a shared identity with
`errors.factor_shared` and points here), step-up, `{ reason }` (3–300 characters). Clears the identity's second factor and recovery codes, ends
every session of every membership, records `identity.factor_reset` in the platform audit and `user.factor_reset` in each
clinic of the person (system actor, platform admin as impersonator). Answer: `{ identity_id, clinics: [names] }`. 404 for
an unknown or anonymised identity.
