# Plan — 068 Database snapshot

## Constitution Check

- I–II: owner-approved MVP v1.67 amendment written first; Phase 17 and feature artifacts agree.
- III–V: developer CLI output follows existing English-only operator CLI pattern; bilingual stories; no API/UI changes.
- VI: snapshot database work in the standalone CLI, like db-roles/rls-check. Add a reasoned layering exception; dynamic
  identifiers from generated Prisma metadata only, quoted centrally, with row values bound through Prisma SQL templates.
- VII: reject production; require owner and effective bypass; validate before mutation; all triggers enabled; no secret
  output; wrapped-key validation through secret-box; local paths constrained against traversal/symlinks; no new dependency.
- VIII: no migration or policy change; extend deletionOrder's optional scope without changing clinic deletion defaults.
- IX: tests first, real isolated PostgreSQL16 source/target roundtrip and regression for inherited role membership.

## Design

- Reuse TarWriter; stream table batches to private temporary files to count/hash them, then write manifest first and pack.
- Add a bounded streaming tar reader local to the snapshot CLI; only regular files/PAX path entries; reject duplicates,
  traversal, malformed checksums, missing/trailing content. Stage privately and validate everything before connecting/writing.
- Export `column::text`, except `encode(bytea,'base64')`, so JS never rounds database types; import via
  `jsonb_array_elements(boundJson::jsonb)` and casts per column to the database's own types. Each cell in transport is a
  string or SQL null (including raw JSON text, avoiding JS numeric rounding); transform bytea to PostgreSQL hex input.
  Values remain bound; identifiers are generated-schema allowlisted. Replace migration-seeded catalogues in fresh targets.
- Extend deletionOrder(names=DELETE); derive deferred optional links from full reversed order. Insert null forward links,
  then patch them in batches after parents exist. Preserve CHECK-dependent FK columns when ordering; self-references
  that participate in CHECKs use parent-ready passes of at most 500 rows. Required identity links put identities first.
- A dedicated single-connection read-only repeatable-read export transaction ensures a consistent database snapshot;
  commit after staging, before gzip; roll back on error. No Prisma interactive transaction. Import has no transaction.
- Legacy arrivals get unused temporary int32 tickets on INSERT, then just ticket_number is immediately set back to NULL;
  the check_in_time trigger stays on and original sequence counters remain unchanged.
- Use shared secret-box wrapped-key authentication to detect same-id/different-key cases without exporting key material.
- Refactor rls-check main into reusable `checkRls(db, role)` preserving all existing coverage/parent-guard/grant checks.
- Refuse reset when audit TRUNCATE trigger exists; this is explicitly allowed by the owner request and avoids disabling it.
- PG16 conditional grant block based on server_version_num; on PG15 retain existing role semantics and check USAGE.

## Validation

Isolated local PostgreSQL16 container at 127.0.0.1:5434 (not the owner's development cluster on 5433),
clinic_system_codex_test and clinic_system_codex_snapshot_test, REDIS_DB=7 and owned temporary uploads.
Server typecheck/lint; all CLI files separately; config/db-roles + shared/tenant-tables/secret-box tests, RLS folder,
affected architecture files separately. No HTTP routes/migrations/frontends/runtime dependencies touched.
Record red/green results and totals in quickstart.md; required independent planner review before merge.
