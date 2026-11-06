# Data Model: Tenant Data Lifecycle and Domains (034)

Two migrations: `20261021090000_organization_status_deleted` (enum value only — an enum value cannot be used in the
transaction that adds it) and `20261021100000_tenant_lifecycle` (tables, columns, indexes, row-level security, the
permission data step, the `org.custom_domains` module for the Enterprise placeholder plan).

## Organization (changed)

| Field | Change |
|---|---|
| `status` | enum `OrganizationStatus` gains `deleted` (terminal; reached only by an executed deletion) |
| `deleted_at` | new, timestamp, optional — when the deletion ran |
| `slug_changed_at` | new, timestamp, optional — last address change (one per 24 h) |

## OrganizationSlugHistory (new, `organization_slug_history`) — RLS by `organization_id`

| Field | Type | Notes |
|---|---|---|
| id | UUID PK | |
| organization_id | UUID FK → organizations RESTRICT | |
| slug | varchar(40) | **unique** — a former name is never reused |
| replaced_at | timestamp | |

## TenantExport (new, `tenant_exports`) — RLS by `organization_id`

| Field | Type | Notes |
|---|---|---|
| id | UUID PK | |
| organization_id | UUID FK RESTRICT | |
| requested_by_user_id | UUID, optional | the Owner, or null when an operator asked (plain reference — users are never removed) |
| requested_by_admin_id | UUID, optional | plain reference |
| status | enum `TenantExportStatus` queued / preparing / ready / failed / expired | |
| progress | int 0–100 | |
| storage_key | varchar(300), optional | `exports/<organization_id>/<id>.tar.gz` |
| size_bytes | bigint, optional | |
| counts | JSON | per table, files, missing files |
| ready_at, expires_at, removed_at | timestamps | expires 24 h after ready; archive removed 7 days after ready |
| last_downloaded_at, download_count | timestamp / int | |
| error | varchar(300), optional | short reason, never data |
| created_at, updated_at | | |

Index `(organization_id, created_at desc)`; partial unique `(organization_id) WHERE status IN ('queued','preparing')`
— one active export per clinic.

## TenantDeletion (new, `tenant_deletions`) — platform-owned, RLS by `organization_id`

| Field | Type | Notes |
|---|---|---|
| id | UUID PK | |
| organization_id | UUID FK RESTRICT | |
| scheduled_for | date | ≥ cancellation + `TENANT_RETENTION_DAYS` |
| retention_ends_at | timestamp | computed at scheduling |
| scheduled_by_admin_id | UUID FK → platform_admins | |
| scheduled_reason | varchar(300) | |
| owner_confirmed_by_user_id | UUID FK → users, optional | |
| owner_confirmed_at | timestamp, optional | |
| owner_copy | enum `DeletionCopy` export_downloaded / kept_elsewhere, optional | |
| status | enum `TenantDeletionStatus` scheduled / confirmed / running / completed / cancelled | |
| cancelled_at, cancelled_reason, cancelled_by_admin_id | | also set by reactivation (`reason = reactivated`) |
| step | varchar(60), optional | resume point (last table finished) |
| result_counts | JSON | rows removed per table, files removed |
| started_at, completed_at | timestamps | |
| created_at, updated_at | | |

Partial unique `(organization_id) WHERE status IN ('scheduled','confirmed','running')`.

## DataSubjectRequest (new, `data_subject_requests`) — RLS by `organization_id`

| Field | Type | Notes |
|---|---|---|
| id | UUID PK | |
| organization_id | UUID FK RESTRICT | |
| patient_id | UUID, optional | plain reference (patients are soft-deleted) |
| patient_file_number | varchar(40), optional | kept when the patient is gone |
| requester_name | varchar(120), optional | required when no patient |
| type | enum `DataRequestType` access / correction / erasure / objection | |
| channel | enum `DataRequestChannel` in_person / phone / email / whatsapp / letter / other | |
| received_at | date | |
| due_at | date | received + 30 days, or the extended date |
| extended_at, extension_reason | | one extension of 30 days |
| status | enum `DataRequestStatus` received / in_progress / completed / refused | |
| decision_reason | varchar(500), optional | required for refused |
| notes | varchar(1000), optional | |
| created_by, updated_by | UUID FK → users | |
| created_at, updated_at, decided_at | | |

Index `(organization_id, status, due_at)`.

## DataSubjectRequestEvent (new, `data_subject_request_events`) — RLS, `organization_id` filled by trigger

`id, request_id FK CASCADE, organization_id, action (created / status_changed / extended / note), from_status, to_status,
reason, user_id, created_at`.

## TenantDomain (new, `tenant_domains`) — RLS by `organization_id`

| Field | Type | Notes |
|---|---|---|
| id | UUID PK | |
| organization_id | UUID FK RESTRICT | |
| host | varchar(253) | lower-case, **unique** across clinics |
| verification_token | varchar(64) | value of the `_clinic-verify.<host>` TXT record |
| status | enum `TenantDomainStatus` pending / active / disabled | (verified = active; certificates come on first visit) |
| verified_at, last_checked_at | timestamps | |
| check_failures | int | three in a row → disabled |
| disabled_reason | enum operator / verification_lost / removed, optional | |
| created_by | UUID, optional | user or admin |
| created_at, updated_at | | |

## RestoreDrill (new, `restore_drills`) — platform table, RLS-exempt

`id, performed_on (date), duration_minutes, result (passed / failed), notes (≤ 1000), recorded_by_admin_id FK,
created_at`.

## Permissions (data step)

| Resource | Actions | Owner | Admin | Others |
|---|---|---|---|---|
| tenant_data | export, delete_confirm | ✓ | — | — |
| data_requests | read, write | ✓ | ✓ | — |
| domains | read, write | ✓ (write) | read | — |

Module `core.admin` owns `tenant_data`, `data_requests`, `domains` (custom-domain writes additionally need the
`org.custom_domains` tool module). Platform permissions: `tenants:export`, `tenants:delete`, `tenants:domains` (platform
owner; `tenants:read` shows the *Data* tab read-only).

> **Amended 2026-11-06 (DOC-02):** the export permission as built is `tenants:data_export` (platform owner only), not `tenants:export`, which already existed from 027 and is held by support and finance (`server/src/config/platform-permissions.ts:55,65,71`).

## State transitions

- Export: queued → preparing → ready → expired; queued/preparing → failed (retry creates a new export).
- Deletion: scheduled → confirmed (Owner) → running → completed; scheduled/confirmed → cancelled (operator or
  reactivation); confirmed → scheduled (Owner withdraws).
- Organisation: cancelled → deleted (only by a completed deletion; terminal).
- Data request: received → in_progress → completed | refused; received → completed | refused.
- Domain: pending → active (verified) → disabled (operator, 3 failed checks, or removed by the Owner); disabled → pending
  (re-added).
