# Data Model — 026 Pilot Readiness

One migration, `server/prisma/migrations/20261009120000_pilot_readiness/` (created with `prisma migrate dev`; additive
only — rollback-safe by construction, R22): one enum, one table, two patient columns, four indexes, one permission
data step. Everything else in this feature is configuration, Redis keys or files.

## PostgreSQL

### Enum `PatientImportStatus`

`previewed` · `applying` · `applied` · `discarded` · `undone` · `failed`

```
previewed ──apply──▶ applying ──(job done)──▶ applied ──undo (≤ 30 days, once)──▶ undone
    │                    └──(job gives up)──▶ failed ──undo (≤ 30 days, once)──▶ undone
    └──discard / expires_at passed──▶ discarded
```

Every other transition is refused with 409 `patient_import.invalid_status` (state-machine unit tests, constitution IX).

### Table `patient_imports` (model `PatientImport`)

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | `gen_random_uuid()` | PK |
| organization_id | uuid | no | | FK → organizations (Restrict) |
| branch_id | uuid | no | | FK → branches (Restrict); must belong to the organisation (service) |
| file_name | varchar(255) | no | | as sent by the client |
| status | `PatientImportStatus` | no | `previewed` | |
| total_rows | int | no | | data rows in the file (≤ 10 000) |
| ready_count | int | no | 0 | includes incomplete |
| incomplete_count | int | no | 0 | ready rows without date of birth or gender |
| duplicate_count | int | no | 0 | |
| refused_count | int | no | 0 | |
| created_count | int | no | 0 | updated per applied chunk (progress) |
| skipped_count | int | no | 0 | unticked duplicates + duplicates found at apply |
| removed_count | int | no | 0 | undo |
| kept_count | int | no | 0 | undo |
| ignored_columns | text[] | no | `{}` | headings not recognised |
| rows | jsonb | yes | | checked rows (shape below); set to NULL when the import becomes applied, failed or discarded |
| created_by | uuid | no | | FK → users |
| applied_by | uuid | yes | | FK → users |
| undone_by | uuid | yes | | FK → users |
| applied_at | timestamptz | yes | | |
| undone_at | timestamptz | yes | | |
| expires_at | timestamptz | yes | | `created_at + 24 h` while `previewed`; NULL afterwards |
| created_at / updated_at | timestamptz | no | now() | |

Indexes (§19 v1.21): `(organization_id, created_at)` B-Tree; `(status, expires_at)` B-Tree.

`rows` JSON (one element per data row, in file order):

```json
{
  "n": 2,                                   // spreadsheet row number (header = 1)
  "group": "ready | duplicate | refused",
  "incomplete": false,
  "values": { "first_name": "…", "last_name": "…", "phone": "…", "date_of_birth": "1990-04-02", … },  // normalised
  "reasons": ["patient_import.reason.phone_invalid"],   // refused only; translation keys + params
  "match": { "kind": "existing | row", "patient_id": "…", "patient_number": "P-00012", "row": 7,
             "by": "phone_name | national_id | name_dob" },          // duplicate only
  "result": "created | skipped | duplicate_since_preview",           // after apply
  "patient_id": "…"                                                   // after apply, created rows
}
```

### Table `patients` — new columns

| Column | Type | Null | Notes |
|---|---|---|---|
| previous_file_number | varchar(50) | yes | trimmed; searchable (exact, case-insensitive); editable in the patient form (Patients Update) |
| import_id | uuid | yes | FK → patient_imports (Restrict); set only by an import |

Indexes: `(organization_id, lower(previous_file_number))` B-Tree (expression index, raw SQL in the migration);
`(import_id)` B-Tree.

`date_of_birth` and `gender` stay nullable in the database (they already are); only the create validator changes for
imported rows (registration through `POST /patients` still requires both, §7 v1.13/v1.14).

Derived, not stored: `details_incomplete = date_of_birth IS NULL OR gender IS NULL` — added to the patient serialiser,
the search/card results and the appointment's patient select.

### Permission data step (same migration)

```sql
INSERT INTO permissions (id, resource, action, description, created_at)
VALUES (gen_random_uuid(), 'patients', 'import', 'Import patients from a spreadsheet', now())
ON CONFLICT (resource, action) DO NOTHING;
-- grant to every organisation's system roles owner and admin (scope all), once
INSERT INTO role_permissions (role_id, permission_id, scope) SELECT r.id, p.id, 'all' FROM roles r … WHERE r.is_system AND r.slug IN ('owner','admin') ON CONFLICT DO NOTHING;
```
(sketch — follow `20261001113728_visit_intake` exactly for column names; replayed by `tests/migrations/patient-import-grants.test.ts`;
`config/permissions.ts` gains `row('patients','import', true, true, false, false, false, false)`.)

### Reports (no schema change)

- Registrations (`report.repository.ts` `registrationRows`, `registrationsOn`): `AND p.import_id IS NULL`; new
  `importedRows` = patients with `import_id` whose import's `applied_at` falls in the period.
- New vs returning (`seenRows`): a patient with `import_id IS NOT NULL` is *returning*.
- Dashboard *New patients today* excludes imported patients.

## Redis (no schema; key catalogue)

| Key | Value | TTL | Purpose |
|---|---|---|---|
| `refresh:<sha256>` | session JSON `{user_id, organization_id, branch_id, user_agent, issued_at, family}` | refresh lifetime | R3 (was raw token) |
| `refresh:user:<userId>` | set of hashes | refresh lifetime | revoke all |
| `refresh:grace:<sha256(old)>` | `{user_id, family}` | 20 s | concurrent refresh (R3) |
| `refresh:used:<sha256(old)>` | user id | remaining refresh lifetime | reuse detection (R3) |
| `auth:revoked-before:<userId>` | epoch ms | access lifetime (15 min) | immediate access-token refusal (R6) |
| `reset:<sha256>` | user id | `PASSWORD_RESET_TTL_MINUTES` | R3 (was raw token) |
| `rl:<bucket>:<subject>:<windowStart>` | counter | window | per-address / per-e-mail limits (R8) |
| `org:<org>:appt:<branch>:…`, `org:<org>:slots:<branch>:…`, `org:<org>:patient:<id>:profile`, `org:<org>:patients:<branch>:search:…`, `org:<org>:rpt:dash:<branch>:…`, `org:<org>:rpt:<report>:…`, `org:<org>:notif:count:<user>` | cached answers | unchanged | R17 (organisation first) |

## Files and configuration (not data, listed for completeness)

- Storage keys unchanged: documents `<org>/<patient>/<year>/<id><ext>`, images `images/<org>/<kind>/<owner>-<uuid><ext>`
  — identical on disk and in the bucket (R18).
- Backups (outside the database): `hourly/<UTC>.dump.age`, `hourly/<UTC>.manifest.json.age`, `daily/…`, `files/…`
  in `BACKUP_REMOTE` (R20).
- Help content: i18next namespace `help` in `client/public/locales/{en,ar}/help.json`; topic metadata in
  `client/src/components/help/helpTopics.ts` (R29).
- New environment variables: MVP App. B v1.21 (`APP_ENV`, `CORS_ORIGINS`, `TRUST_PROXY`, `COOKIE_SECURE`,
  `MAX_JSON_BODY`, `RATE_LIMIT_*`, `ERROR_TRACKING_DSN`, `SUPPORT_*`, `S3_*`, `BACKUP_*`) plus development-only
  `CACHE_BYPASS` and test-only `S3_TEST_ENDPOINT`.
