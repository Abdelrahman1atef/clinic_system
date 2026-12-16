# WP-01 work sequence

Codex owns specification only. Assign one execution lead per child before Ready. Estimates are engineering days within the 4 to 8 person-week envelope. T006 and T007 allow concurrent read-only preparation. Serialize writes and tests. Use [plan](plan.md) for risks, paths and rollback and [acceptance](acceptance.md) for exit checks. Gap groups identify scoped contributions only.

| Child | Parent | Needs | Outcome | Gap to requirements | Checks | Days | Required artifact |
|---|---|---|---|---|---|---:|---|
| WP-01-T117-01 | T117 | T124 | Establish strict isolation from existing databases and Redis | G65 FR-017 | POC-001 | 1 | Isolation manifest, ISO preflight and closure, ABORT cleanup contract |
| WP-01-T006-01 | T006 | T117 | Prepare disposable infrastructure and synthetic fixtures | G03 FR-001/FR-002 | POC-001 | 2 | Fixture manifest |
| WP-01-T007-01 | T007 | T117 | Verify production build provenance and runtime dependencies | G02 FR-001/FR-009 | POC-001 | 2 | Build hashes |
| WP-01-T008-01 | T008 | T006, T007 | Provision PostgreSQL roles, migrations, Redis and storage | G05 FR-002/FR-003/FR-004/FR-005 | POC-001 | 2 | Role and migration report |
| WP-01-T009-01 | T009 | T008 | Start existing production API, workers and React assets | G03 FR-001/FR-002 | POC-001 | 1 | Startup logs |
| WP-01-T010-01 | T010 | T009 | Verify local authentication and independent clients | G08 FR-006/FR-007/FR-097, G20 FR-011 | POC-002, POC-003, POC-015, POC-016 | 2 | Session and [per-cell refusal results](refusals.md) |
| WP-01-T011-01 | T011 | T010 | Verify patient, appointment, encounter and dental workflows | G16 FR-007/FR-035 | POC-004, POC-005, POC-006, POC-007, POC-008, POC-009 | 3 | Clinical readbacks |
| WP-01-T012-01 | T012 | T011 | Verify invoices, payments, accounting, audit and documents | G16 FR-007/FR-035, G27 FR-009/FR-010 | POC-010, POC-011, POC-012, POC-013, POC-014 | 4 | Ledger and audit reconciliation |
| WP-01-T013-01 | T013 | T012 | Verify WAN loss, client closure and service restart | G08 FR-006/FR-007/FR-097, G16 FR-007/FR-035, G26 FR-016 | POC-017, POC-018, POC-019, POC-020, POC-021, POC-022, POC-023 | 4 | Recovery comparison, offline matrix and ABORT witness |
| WP-01-T014-01 | T014 | T013 | Record backend and doctor-facing performance baselines | G07 FR-013, G25 FR-013/FR-032, G36 FR-013/FR-017 | POC-024 | 6 | Latency distributions |
| WP-01-T015-01 | T015 | T014 | Publish feasibility evidence, blockers and exact source diff | G02 FR-001/FR-009, G08 FR-006/FR-007/FR-097, G40 FR-005/FR-079 | POC-024 | 1 | M1 dossier including ISO closure and ABORT verdict |

Reserve EV-Tnnn-01-POC-nnn-Rnnn per child, case and attempt. Include all 24 case references in T015. Link T015 to WP-02, WP-03 and WP-14 and pass build findings to WP-06. Never count retries as new tasks.

T117 owns [POC-001 ISO and ABORT](acceptance.md#poc-001-mandatory-isolation-cases). Require ISO preflight before T006/T007. T013 witnesses ABORT on a separate run and records all 13 POC-017 rows. T010 owns POC-016, with T011 and T012 supplying independent clinical and financial controls as applicable. T015 verifies every subcase, cleanup inventory and T014 scorecard. Index subcases and cells within existing evidence records without adding canonical cases or children.
