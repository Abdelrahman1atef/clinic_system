# Implementation Plan: Patient Timeline, Duplicates and Numbering

**Branch**: `008-patient-timeline-duplicates` | **Date**: 2026-09-22 | **Spec**: [spec.md](./spec.md)

## Summary

Complete Module 3: a per-organisation, sequence-safe patient number with a configurable prefix; the §19
patient indexes (incl. a pg_trgm GIN name index); a pluggable timeline aggregator (appointments + audit
today, later modules register sources); duplicate detection (endpoint + non-blocking warning on create);
advanced search; minor-patient emergency-contact rule; Redis caching of profiles and searches; and the
client profile/registration/list upgrades.

## Technical Context

TypeScript 5.9/6 · no new deps · PostgreSQL (`pg_trgm` extension, counter table, org prefix, indexes) + Redis · Jest/Vitest · constitution VI/VII/III/IV/IX.

## Constitution Check

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ | ✅ | §7 timeline/rules/endpoints/caching, §19 indexes, §21 cases |
| II | phases.md | ✅ | Phase 2 profile ⚠, duplicate detection |
| III | en/ar | ✅ | `patient_profile.*`, `add_patient.*`, `patients.*` additions |
| IV | Kit only | ✅ | Alert/DetailCard/Timeline/FilterBar/Pagination/Badge |
| V | Envelope | ✅ | helpers |
| VI | Layers/migrations | ✅ | patient module extended; `timeline` registry in `patient.timeline.ts`; hand-written migration seeds the counter from existing rows |
| VII | Security | ✅ | `patients:read/create/update`; org scoping through branch |
| VIII | Data model | ✅ | counter table with timestamps; indexes |
| IX | Tests | ✅ | SC-001..003 |

**Gate result**: PASS.

## Research decisions

- **R1 Numbering**: `sequence_counters` (`organization_id`, `name`, `value`, timestamps; PK (organization_id, name)); `UPDATE … SET value = value + 1 RETURNING value` with `INSERT … ON CONFLICT` bootstrap — atomic under concurrency. Migration seeds `patients` counters from `MAX(patient_number digits)` per organisation. `patient_number` stays globally unique; multi-organisation deployments use distinct prefixes (documented).
- **R2 Trigram index**: `CREATE EXTENSION IF NOT EXISTS pg_trgm` in the migration; Prisma index `@@index([first_name(ops: raw("gin_trgm_ops")), last_name(ops: raw("gin_trgm_ops"))], type: Gin)` so the schema stays the source of truth; quick search switches to `contains` (ILIKE) which the index serves.
- **R3 Timeline registry**: `patient.timeline.ts` exports `registerTimelineSource({ type, load })`; the patient module registers `appointment` and `audit`; later modules register theirs at import time. Items normalised to `{ id, type, date, title_key, title_params, status, ref }` — titles are translation keys so the client localises.
- **R4 Duplicates**: normalise phone (digits only, keep leading +), lower-case names; query `phone IN (raw, normalised)` AND name ILIKE; org-wide via `branch.organization_id`; includes inactive.
- **R5 Cache**: `patient:<id>:profile` (300 s), `patients:<branchId>:search:<hash>` (120 s); `invalidatePatient(id)` called by patient writes and by appointment writes (service hook).
- **R6 Client**: profile = alerts card (danger Alert when allergies/chronic/medications; warning for no-shows) + DetailCard demographics + financial card + quick actions + Timeline with type filter chips; registration = duplicate pre-check on blur of phone/name fields (debounced), warning Alert with links, extra fields; list = FilterBar with tags/gender/status + Pagination over `POST /patients/search`.
