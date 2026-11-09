# Endpoint contracts — 003 rbac-permissions

All responses use the standard envelope (`specs/001-foundation-hardening/contracts/api-envelope.md`).
All routes require `Authorization: Bearer <jwt>`; permission shown in brackets.

## GET /api/v1/permissions  [roles:read]

```json
{ "status": "success", "data": [
  { "resource": "patients", "actions": [
      { "id": "…", "action": "read", "qualifiers": [] },
      { "id": "…", "action": "create", "qualifiers": [] } ] },
  { "resource": "appointments", "actions": [
      { "id": "…", "action": "read", "qualifiers": ["own"] }, … ] }
] }
```

## GET /api/v1/roles  [roles:read] · GET /api/v1/roles/:id  [roles:read]

Role payload:

```json
{ "id": "…", "organization_id": "…", "name": "Receptionist", "slug": "receptionist",
  "description": null, "is_system": true, "created_at": "…", "updated_at": "…",
  "permissions": [ { "resource": "patients", "action": "read", "scope": "all" }, … ],
  "user_count": 3 }
```

## POST /api/v1/roles  [roles:write]

Body: `{ name, slug (^[a-z0-9_]+$), description? }` — `organization_id` is taken from the token
(ignored if sent). 201 with the role payload (`permissions: []`).

## PUT /api/v1/roles/:id  [roles:write]

Unchanged (name/slug/description); system role slug locked (409 `errors.system_role_locked`).

## PUT /api/v1/roles/:id/permissions  [roles:write]

Body: `{ "permissions": [ { "resource": "patients", "action": "read", "scope": "all" }, … ] }` — replaces
the whole grant set. `scope` optional (default `all`); must be one of the pair's allowed qualifiers or
`all`. Errors: 400 unknown pair / bad scope (field `permissions[i]`), 404 role not in caller's org,
409 `errors.owner_role_locked` for the `owner` role. 200 with the role payload,
message `messages.role_permissions_updated`.

## DELETE /api/v1/roles/:id  [roles:write]

409 `errors.system_role_locked` for system roles; 409 `errors.role_in_use` when any user holds it.

## POST /api/v1/users  [users:write]

Body gains **required** `role_ids: string[]` (≥ 1 UUIDs, all roles of the caller's organisation;
otherwise 400 field `role_ids`). Granting `owner` requires the caller to hold `owner`
(403 `errors.owner_role_restricted`). User payload gains
`roles: [{ id, name, slug }]`.

## PUT /api/v1/users/:id/roles  [users:write]

Body: `{ "role_ids": string[] }` (≥ 1). Errors as above plus 409 `errors.last_owner` when the change
would leave the organisation without an active owner. 200 with the user payload,
message `messages.user_roles_updated`.

## DELETE /api/v1/users/:id  [users:write]

Now also 409 `errors.last_owner` when deactivating the last active owner.

## GET /api/v1/users, GET /api/v1/users/:id  [users:read]

Scoped to the caller's organisation (foreign ids → 404). Payload includes `roles`.

## POST /api/v1/auth/login  (public)

```json
{ "status": "success", "message": "Logged in successfully", "data": {
  "token": "<jwt with { id, email, organization_id, branch_id, roles: ["owner"] }>",
  "user": { …public user fields…, "roles": ["owner"],
            "permissions": ["organization:read", "organization:write", …] } } }
```

## POST /api/v1/organizations  [organization:write]

Re-opened. Creates the organisation and provisions the six system roles with default grants.
201 with the organisation payload.

> **Amended 2026-11-06 (DOC-02):** This endpoint no longer exists. `server/src/modules/organization/organization.routes.ts` has no `POST /` ("027: creating an organisation is a platform action"); clinics are created from the operator console (`platform-tenant.service.ts` `provisionTenant`, which calls `permissionService.provisionDefaultRoles`, line 465). See MVP spec §25.

## Error semantics added by the middleware

| Situation | Status | Key |
|---|---|---|
| Token valid but user missing / not active | 401 | `errors.account_inactive` |
| No held role grants the pair | 403 | `errors.forbidden` |
