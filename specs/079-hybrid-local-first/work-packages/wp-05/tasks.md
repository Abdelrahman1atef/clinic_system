# WP-05 work sequence

One accountable lead per child, assigned before Ready. Estimates are engineering days. Read [plan.md](plan.md) for order and key custody, and [acceptance.md](acceptance.md) for exit checks.

| Child | Parent | Needs | Outcome | Gap to requirements | Checks | Days | Required artifact |
|---|---|---|---|---|---|---:|---|
| WP-05-T036-01 | T036 | WP-02 T016-01 (restated from T019, T118, both deferred - the manifest enumerates what exists and needs neither the diagnostics surface nor the export classification) | A recovery point that names every part of the installation, not just the database | G14, G22 FR-089/FR-090 | DR-01, DR-03 | 5 | Extended manifest: tables, documents with hashes, configuration, key material references, application version, migration history, pending external operations. **It also fixes where the local dead-man switch lives**: `BACKUP_HEARTBEAT_FILE` is an absolute path, because the backup writes it and the API reads it, and a relative path resolves to two different places |
| WP-05-T036-02 | T036 | T036-01 | Backup age and last success are visible, and the RPO is measurable | G14 FR-090 | DR-04 | 2 | Freshness record, RPO report at the one-hour target |
| WP-05-T071-01 | T071 | T036-01, T038-01 | Mandatory local backup to clinic-controlled media, everything encrypted | G09, G23 FR-091 | DR-02, DR-03 | 6 | Local target profile, attachment encryption, no plaintext in the target |
| WP-05-T071-02 | T071 | T071-01 | Defined behaviour when the target is absent, and retention that does not depend on an upload | G23 FR-091 | DR-02 | 3 | Absent-target behaviour, retention rule, clinic-visible reason |
| WP-05-T038-01 | T038 | T126-01 | Key hierarchy: data key, wrapping key, machine-local protection, versioned history, rewrapping | G21, G80 FR-009/FR-010 | SEC-07, DR-05 | 6 | Key design, rewrap procedure, old-archive drill |
| WP-05-T038-02 | T038 | T038-01 | Custody: independent recovery material, dual authorization, truthful failure when all material is lost | G21, G80 FR-010/FR-011 | DR-05 | 3 | Custody procedure, lost-key drill result |
| WP-05-T039-01 | T039 | T071-01, WP-04 T132 | Authorized clean-host restore with session invalidation and fencing | G14, G78 FR-015/FR-016 | DR-01, DR-06 | 5 | Restore procedure, session invalidation, fencing evidence |
| WP-05-T040-01 | T040 | T039-01 | Clinical and financial recovery rehearsals against the §19.4 objectives | G14, G22, G27 FR-030/FR-032 | DR-07 | 4 | Rehearsal records: four hours, zero missing files, zero unreconciled totals |
| WP-05-T126-01 | T126 | WP-03 T061 | Live storage at rest, per edition, including what Home cannot do | G79 FR-009 | SEC-06 | 4 | Edition matrix of achievable protection, tests on removed media |

Thirty-eight engineering days.

**Order.** T126-01 first, because T038-01 needs to know what the platform can protect and because the edition decision makes it the sharpest question in the package. T036-01 next (the manifest defines the recovery point), then T038-01 and T071-01 together, then T071-02, T038-02, T039-01, T036-02 and T040-01 last.

**Parallelism.** T036-01 and T126-01 can run at the same time. T071-01 and T038-01 touch the same script and the same key material and must not be written by two leads.

**What can start without evidence from the owner.** T126-01 can begin as soon as T061's edition evidence exists, and T036-01 as soon as WP-02's profile lands, because the manifest names the configuration that profile defines. Nothing in this package needs the proof run, and nothing in it may be described as verified until a restore has actually been performed and recorded.
