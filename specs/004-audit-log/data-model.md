# Data Model — 004 audit-log

## audit_logs

| Column | Type | Constraints |
|---|---|---|
| id | uuid | PK |
| organization_id | uuid | FK → organizations |
| branch_id | uuid | FK → branches, nullable |
| user_id | uuid | FK → users (actor) |
| action | AuditAction | create / read / update / delete / login / logout / export / print |
| entity_type | varchar | e.g. patient, user, role, organization, branch |
| entity_id | uuid | affected record (actor id for login/logout) |
| description | varchar | e.g. "update patient 3f9c…" (data; the client localises from action + entity_type) |
| changes | jsonb | nullable; `{ field: { before, after } }` (spec §17), never password fields |
| ip_address | varchar | nullable |
| user_agent | varchar | nullable |
| created_at | timestamp(3) | default now |

Indexes (§19): `(entity_type, entity_id)`, `(user_id, created_at)`; plus `(organization_id, created_at)` for the list view.

Trigger `audit_logs_immutable` BEFORE UPDATE OR DELETE → RAISE EXCEPTION 'audit logs are immutable'.

## Registry (code, `audit.registry.ts`)

| route resource | entity_type | prisma model | before include | sensitive read |
|---|---|---|---|---|
| organizations | organization | organization | — | no |
| branches | branch | branch | — | no |
| users | user | user | roles (flattened) | no |
| roles | role | role | permissions (flattened) | no |
| patients | patient | patient | — | **yes** |
| auth/login | user (`login`) | — | — | — |
| auth/logout | user (`logout`) | — | — | — |

## Locale keys

Client `audit`: `title, filters, entity_type, action, user, from, to, all, time, actor, entity, description, details, hide_details, no_changes, before, after, no_entries, describe` (+ `describe` uses `{{action}} · {{entity}}`), `common.apply`, `common.reset`. Server: `fields.entity_type, fields.action, fields.user_id, fields.from, fields.to, fields.type`.
