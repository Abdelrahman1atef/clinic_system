# 068 — Development database snapshot

Owner request: 2026-11-24; Lane 3 H2/H3/H5/H6; explicit owner "go" and full permission received in this chat.
Product source: MVP v1.67 §24 P24/P57–P59 amendment; §3 O8 production backups remain separate.
Roadmap: phases.md Phase 17.

## User stories

1. EN: As a developer, I export every clinic and platform table with exact scalar values, optional audit/events and
   optional document objects into one portable archive. AR: بصفتي مطوراً، أصدّر بيانات العيادات والمنصة بدقة في ملف واحد.
2. EN: As a developer, I load an archive into an empty migrated dev/staging database without Redis or long transactions,
   verify row counts and RLS, and learn which accounts need MFA setup. AR: أحمّل النسخة في قاعدة تطوير فارغة وأتحقق من
   عدد السجلات وعزل العيادات وأعرف الحسابات التي تحتاج إعداد المصادقة الثنائية مجدداً.
3. EN: As a managed-Postgres operator, I repair non-inherited owner memberships. AR: أصلح وراثة دور مالك قاعدة البيانات.

## Functional requirements

- FR-001: `db-snapshot.ts export --out <file>` / `db:snapshot:export`; default server/.snapshots, gitignored. Owner URL only;
  production refusal before connection, table ownership and effective bypass checks. All Prisma tables except ledger.
- FR-002: tar.gz: manifest.json first (version, latest migration, row counts, SHA256, column metadata); table JSONL and optional
  `files/` document objects. All PostgreSQL columns exported as text or SQL null; bytea base64; JSON preserved as text.
- FR-003: `--skip-audit`, `--skip-events`, `--files`; omitted tables declared explicitly; print per-table counts.
- FR-004: `import --file <file> [--reset]` / `db:snapshot:import`; validate complete archive, counts, checksums, columns and
  exact migration before writes. Without reset, only migration-seeded global catalogues may already exist; replace those
  children-first. Refuse existing application rows, including partially loaded targets.
- FR-005: extend `deletionOrder` to all models for this caller only; reverse for insertion; identities before users;
  deferred optional cyclic/self links except those needed by CHECKs (keep them and order self-reference batches by
  available parents); preserve legacy NULL tickets without allocating counters. Multi-row batches ≤500 and bounded
  parameter count; no interactive transaction. Export alone uses a dedicated repeatable-read read-only transaction.
- FR-006: owner TRUNCATE reset; refuse an audit TRUNCATE guard before mutation; triggers always enabled. No CASCADE to
  unlisted tables, no ledger writes, no Redis, application imports, caches or queue work.
- FR-007: validate actual wrapped data keys, not key ids. Clear unreadable boxes and related MFA state, identify accounts;
  disconnect channels, inactivate card tokens, revoke unusable signing units. Preserve counts and password hashes silently.
- FR-008: compare every table count and run shared RLS checks after import; print restart advice; return failure on mismatch.
- FR-009: PG16+ grants use `WITH INHERIT TRUE` even for existing membership; PG15 compatibility; app stays excluded.
- FR-010: document both commands, stopped writers, partial-import recovery, optional files and sensitive-data handling.

## Success criteria

- Real PostgreSQL 16 round trip into a separate freshly migrated database reproduces every table count, cyclic links,
  exact decimals/timestamps/JSON/binary values and identities, with active triggers and Redis unavailable.
- Tests refuse production, mismatch and nonempty/reset-guard targets before changes; different actual keys with the same
  id clear factors; compatible keys retain them; malformed archives and unsafe file keys cannot write to the target.
- Managed owner with an existing non-inherited grant gains `USAGE`; applicable local gate passes and is recorded.
