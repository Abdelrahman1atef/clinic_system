# Endpoint contracts — 004 audit-log

All behind `Authorization` + `audit_logs:read` (Owner, Admin). Envelope as usual. No write routes exist.

## GET /api/v1/audit-logs

Query: `entity_type?`, `action?` (AuditAction), `user_id?` (uuid), `from?`/`to?` (ISO date), `skip?` (≥0), `take?` (1–100, default 20).

```json
{ "status": "success", "data": {
  "items": [ { "id": "…", "action": "update", "entity_type": "patient", "entity_id": "…",
               "description": "update patient …", "changes": { "phone": { "before": "+9665…", "after": "+9665…" } },
               "ip_address": "::1", "user_agent": "…", "created_at": "…",
               "user": { "id": "…", "first_name": "Admin", "last_name": "User", "email": "…" } } ],
  "total": 42, "skip": 0, "take": 20,
  "meta": { "entity_types": ["organization", "branch", "user", "role", "patient"], "actions": ["create", …] } } }
```

## GET /api/v1/audit-logs/entity/:type/:id

`:type` = entity_type, `:id` uuid. Same item shape, newest first, `skip/take` supported.

## GET /api/v1/audit-logs/user/:id

Entries where `user_id = :id` (actor), newest first, `skip/take` supported. Foreign-organisation user → empty list.

## Middleware behaviour (not an endpoint)

| Request | Entry |
|---|---|
| POST /api/v1/<res> → 201 | create, entity_id = data.id |
| PUT/PATCH /api/v1/<res>/:id[/…] → 200 | update, changes = diff(before, data) |
| DELETE /api/v1/<res>/:id → 200 | delete, entity_id = :id |
| POST /api/v1/auth/login → 200 | login, user_id = entity_id = data.user.id |
| POST /api/v1/auth/logout → 200 | logout |
| GET /api/v1/patients/:id → 200 | read |
| any ≥ 400, /health, list GETs | nothing |
