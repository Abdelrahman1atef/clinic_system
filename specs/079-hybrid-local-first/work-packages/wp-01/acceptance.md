# WP-01 acceptance

Each automated scenario starts with its own synthetic fixture or a freshly reconstructed prerequisite sequence. Use a unique run namespace and stable operation IDs within retries. Check exact persisted outcomes. Preserve failed observations. Evidence includes the listed assertion and redacted artifact for every child contributing to a shared case.

| Case | Scenario | Automated action and failure check | Evidence |
|---|---|---|---|
| POC-001 | API and worker startup | Check API readiness and observed worker jobs separately. Reject wrong DB identity before startup | Ready services and startup logs |
| POC-002 | Owner authentication and MFA | Enroll synthetic owner and use MFA. Reject invalid code without issuing a session | Valid local session |
| POC-003 | Independent staff sessions | Use separate receptionist and clinician cookie jars. Log out one and verify the other still works | Separate authenticated contexts |
| POC-004 | Patient registration and search | Register a bilingual synthetic patient. Search by identifier after reload and verify one record | Persisted synthetic record |
| POC-005 | Appointment creation | Book provider and patient in an open slot. Check conflicting booking refusal | Valid scheduled appointment |
| POC-006 | Check-in and waiting room | Check in once and reread waiting list. Repeated request must not duplicate the entry | Correct state transition |
| POC-007 | Encounter creation | Start visit with assigned provider. Verify receptionist cannot perform clinical writes | Authorized visit |
| POC-008 | Dental chart changes | Record tooth and surface changes. Reload with authorized second client and compare | Persisted clinical chart |
| POC-009 | Treatment and completion | Record required clinical details and billable treatment then complete. Reject invalid transition | Correct clinical transitions |
| POC-010 | Invoice creation and issue | Issue visit draft once. Compare number, item totals and tax with independent fixture calculation | Correct numbering and amounts |
| POC-011 | Payment and receipt | Record payment and retrieve receipt. Compare custody, paid amount and balance before and after retry | Correct balance and custody evidence |
| POC-012 | Accounting recovery | Resume accounting worker after committed source event. Verify one balanced posting per source after replay | Existing source event posted once |
| POC-013 | Document upload and retrieval | Upload synthetic file, compare download SHA-256 and reject unauthorized download | File hash parity |
| POC-014 | Audit persistence | Drain audit and verify actor, branch, entity and action after restart. Flag absent entries | Attributable audit record |
| POC-015 | Concurrent staff activity | Interleave staff edits and observe conflict handling. Fail on silent loss of confirmed changes | Shared consistent committed state |
| POC-016 | Unauthorized access | Attempt forbidden role and cross-tenant access with isolated fixtures. Verify no data disclosure or mutation | Expected refusal |
| POC-017 | WAN isolation | Block WAN for proof network only. Repeat essential POC-002 through 014 using new keys and verify no external delivery | Essential workflows operational |
| POC-018 | Client termination | Close both clients with queued work. Verify host processes job once independently | Host tasks continue |
| POC-019 | API and worker restart | Restart API and worker separately. Reauthenticate as needed and reread committed state | Operational recovery |
| POC-020 | Financial reconciliation | Compare source IDs, journal totals, receipts and outstanding balances across outages. Reject duplicates | Zero duplicate posting |
| POC-021 | PostgreSQL restart | Restart dedicated PostgreSQL after acknowledged save. Compare saved records and file references | Confirmed writes preserved |
| POC-022 | Redis restart | Restart dedicated Redis. Check session validation, queue recovery and no repeated effects or silent job loss | Defined session and queue recovery |
| POC-023 | Local backup feasibility | Quiesce writes and drain jobs. Restore DB and files into second isolated target and compare counts, ledger and hashes | Consistent recoverable sample |
| POC-024 | Performance baseline | Capture calibrated Windows frames and separate API samples per protocol. Reject missing or unreliable measurements | Actual input-to-visible-render and save confirmation measurements with separate API results |

## Performance protocol

Apply frozen sections 21 and 32 under OD-40. T014 is a physical x64 baseline only. T047 qualifies commercial devices. Use Solo with 5,000 synthetic patients and two simultaneous staff as the reference. Include charts, files, appointments, ledger history and reports. Record deviations and all section 21 targets including launch, readiness, chart FPS, failure rate, backup overhead and recovery lag. Mark unavailable metrics explicitly.

Use synchronized automated Windows input and calibrated frame capture. Timestamp input to first expected visible frame and save initiation to first visible confirmation after authoritative commit. Correlate with server response and persisted readback. Reject optimistic indicators, uncorrelated clocks or missing frames. No browser rounds. Measure API timing separately.

Collect at least 1,000 valid samples per latency-sensitive workflow and configuration across three independent runs. Preserve raw intervals, device and OS, build hashes, workload, concurrency, calibration error, overhead, failures, exclusions and reasons. Report p50/p95/p99 and compare each workflow against section 21. Separate target misses from invalid evidence. Missing valid measurements block M1.

## Disposition

Require all cases, isolation and cleanup proof, exact diff, independent clinical, financial, privacy and security review and owner acceptance. Lost confirmed writes, duplicate financial effects or unresolved failures prevent a pass. Report blockers and limitations even on no-go. No automatic WP-02 start.
