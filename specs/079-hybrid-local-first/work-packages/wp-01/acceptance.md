# WP-01 acceptance

**Acceptance is the owner's, and he closed it on 2026-12-24.** He reported the point closed on his own Windows 11 PC and his Windows 10 VM ("احنا قفلنا النقطة دى من جهازى و VM"). The evidence for POC-001 to POC-024 is therefore his own run, held by him, and this lane does not schedule a machine run to reproduce it. The tables below stay as the definition of what those runs had to show.

Each automated scenario starts with its own synthetic fixture or a freshly reconstructed prerequisite sequence. Use a unique run namespace and stable operation IDs within retries. Check exact persisted outcomes. Preserve failed observations. Evidence includes the listed assertion and redacted artifact for every child contributing to a shared case.

| Case | Scenario | Automated action and failure check | Evidence |
|---|---|---|---|
| POC-001 | API and worker startup | Check API readiness and observed worker jobs separately. Reject wrong DB identity before startup | Ready services and startup logs |
| POC-002 | Owner authentication and MFA | Enroll synthetic owner and use MFA. Reject invalid code without issuing a session | Valid local session |
| POC-003 | Independent staff sessions | Use separate receptionist and clinician cookie jars. Log out one and verify the other still works | Separate authenticated contexts |
| POC-004 | Patient registration and search | Register a bilingual synthetic patient. Search by identifier after reload and verify one record | Persisted synthetic record |
| POC-005 | Appointment creation | Book provider and patient in an open slot. Check conflicting booking refusal | Valid scheduled appointment |
| POC-006 | Check-in and waiting room | Check in once and reread waiting list. Repeated request must not duplicate the entry | Correct state transition |
| POC-007 | Encounter creation | Start visit with assigned provider. Verify receptionist cannot perform clinical writes per the [refusal matrix](refusals.md) | Authorized visit |
| POC-008 | Dental chart changes | Record tooth and surface changes. Reload with authorized second client and compare | Persisted clinical chart |
| POC-009 | Treatment and completion | Record required clinical details and billable treatment then complete. Reject invalid transition | Correct clinical transitions |
| POC-010 | Invoice creation and issue | Issue visit draft once. Compare number, item totals and tax with independent fixture calculation | Correct numbering and amounts |
| POC-011 | Payment and receipt | Record payment and retrieve receipt. Compare custody, paid amount and balance before and after retry | Correct balance and custody evidence |
| POC-012 | Accounting recovery | Resume accounting worker after committed source event. Verify one balanced posting per source after replay | Existing source event posted once |
| POC-013 | Document upload and retrieval | Upload synthetic file, compare download SHA-256 and reject unauthorized download | File hash parity |
| POC-014 | Audit persistence | Drain audit and verify actor, branch, entity and action after restart. Flag absent entries | Attributable audit record |
| POC-015 | Concurrent staff activity | Interleave staff edits and observe conflict handling. Fail on silent loss of confirmed changes | Shared consistent committed state |
| POC-016 | Unauthorized access | Run the [refusal matrix](refusals.md): all 29 rows × 6 roles (174 cells), the composed-role case and the 34 branch-scoped repeats. Attempt forbidden role, own-scope, branch and cross-tenant access with isolated fixtures. Verify no data disclosure or mutation | Expected refusal for every cell |
| POC-017 | WAN isolation | Block WAN for proof network only. Require every offline matrix row below and verify no external delivery | Essential workflows operational |
| POC-018 | Client termination | Close both clients with queued work. Verify host processes job once independently | Host tasks continue |
| POC-019 | API and worker restart | Restart API and worker separately. Reauthenticate as needed and reread committed state | Operational recovery |
| POC-020 | Financial reconciliation | Compare source IDs, journal totals, receipts and outstanding balances across outages. Reject duplicates | Zero duplicate posting |
| POC-021 | PostgreSQL restart | Restart dedicated PostgreSQL after acknowledged save. Compare saved records and file references | Confirmed writes preserved |
| POC-022 | Redis restart | Restart dedicated Redis. Check session validation, queue recovery and no repeated effects or silent job loss | Defined session and queue recovery |
| POC-023 | Local backup feasibility | Quiesce writes and drain jobs. Restore DB and files into second isolated target and compare counts, ledger and hashes | Consistent recoverable sample |
| POC-024 | Performance baseline | Capture calibrated Windows frames and separate API samples per protocol. Reject missing or unreliable measurements | Actual input-to-visible-render and save confirmation measurements with separate API results |

## POC-001 mandatory isolation cases

These and the matrices below are independently scored subcases of the frozen parents. A missing, failed or inconclusive subcase blocks its parent and T015 acceptance. Keep a separate result and artifact under the parent evidence ID for each.

### ISO · T117 before T006 or T007, then closure at T015

Assert that only the manifest can select resources. Before provisioning, capture read-only host inventory and approved ownership metadata per [plan](plan.md), including existing service identities, listeners, data roots, environment file hashes and clean source state. Compare every resolved binding including all three database URLs, Redis and storage against exclusive reservations. Never connect to a real database to check it.

Challenge the preflight with separate inert manifest copies substituting a foreign cluster ID, shared Redis port, redirected upload junction and inherited environment file. Each must stop before any connection, write or provisioning. Require an unchanged valid copy to pass. Retain redacted expected/actual identities, rejection reasons and zero-operation traces. Any mismatch or unknown blocks setup.

After provisioning, verify actual proof identities before first write, each restart, restore and teardown. Correlate process access logs with the manifest throughout. **Pass** requires successful preflight, zero proof access to protected services or data beyond authorized inventory observation and a final inventory matching the original protected state with no owned residue after [cleanup](plan.md). T117 releases setup on preflight alone. Keep closure evidence open until teardown.

### ABORT · T117 cleanup contract exercised during T013

Use a fresh, expendable run after startup. Record one acknowledged synthetic write and pause an owned worker with a second operation queued. Interrupt the orchestrator before normal teardown. Keep egress denied. From the persisted manifest independently recover ownership, preserve readback of the confirmed write and queue state, then follow [stop and rollback](plan.md#stop-and-rollback). Never replay pending work externally. Repeat cleanup to prove a no-op. In a manifest copy make ownership ambiguous and require quarantine without deletion.

**Pass** requires a timestamped interruption, retained sanitized evidence, no duplicate or lost acknowledged effect before authorized disposal, no surviving proof process, listener, scheduled restart, credential, trust entry, data or temporary root, and unchanged shared inventory and source diff on both sweeps. Record before, interrupted and after inventories plus revocation results. Residue or uncertainty blocks passage. POC-023 restore cannot substitute for this case.

## POC-017 offline matrix · T013

Every row is mandatory. Repeat the full source case including its named failure checks with fresh prerequisites and new keys, retaining the same ID within a retry. Deny WAN before setup of each scenario through readback, worker drain and delayed retry observation. Keep private HTTPS, DNS, storage and the isolated heartbeat receiver reachable. Record the exact local allowlist and observation window covering configured retry and polling intervals.

| Source | Required result with WAN denied |
|---|---|
| 002 | Local owner MFA works. Bad code yields no session. |
| 003 | Separate staff sessions survive the other client's logout. |
| 004 | Reload and search return one bilingual record. |
| 005 | One open slot booked. Conflict refused. |
| 006 | Retry leaves one check-in and waiting entry. |
| 007 | Assigned provider starts encounter. Reception clinical write refused. |
| 008 | Second authorized client reads identical tooth and surface changes. |
| 009 | Treatment completes with recorded details. Invalid transition refused. |
| 010 | One issued number and independently matched items, tax and total. |
| 011 | Retry leaves one payment, matching receipt, custody and balance. |
| 012 | Worker replay yields one balanced posting per committed source. |
| 013 | Download hash matches. Unauthorized download refused. |
| 014 | After restart the drained audit preserves actor, branch, entity and action. |

For each row retain time-correlated, redacted client, API, worker and service evidence by run ID. Require all four checks below. An empty capture without verified coverage is inconclusive and blocks passage.

- **Outbound attempts** — correlate process connection events, firewall denies and boundary capture across all interfaces. Require zero off-list attempts (even blocked) and zero deliveries, including deferred channel or gateway sends. Inspect pending queues before disposal without reconnecting.
- **DNS** — private resolver logs and network capture show only approved internal lookups, no external names, forwarding or alternate resolver attempts.
- **Telemetry** — compare exporter, crash reporting and update logs, spools and destinations with the capture. Require zero external submissions, attempts or queued exports.
- **Clock sync** — record time source, offset and time-service events. Require zero external NTP or other time queries and valid local calibration throughout. Never adjust a shared clock.

Before relying on each observer, inject a labelled synthetic violation into an isolated trace copy and require detection. Confirm local traffic is visible. Never probe an external destination. Distinguish unrelated host noise by process attribution, blocking on ambiguity.

## POC-024 local scorecard · T014

Frozen §21.1 provisional budgets. Record observed values and hit or miss per line. Both latency ceilings must hold for a hit. Missing or invalid required evidence blocks M1. Report valid deviations for review under OD-40, reserving commercial qualification for T047. Integrity failures always block acceptance.

| Workflow | p95 target | p99 target |
|---|---:|---:|
| Typing response | 50 ms | 100 ms |
| Tooth-selection visual response | 100 ms | 200 ms |
| Patient search API | 300 ms | 600 ms |
| Patient opening | 1 second | 2 seconds |
| Encounter save confirmation | 750 ms | 1.5 seconds |
| Routine financial write | 750 ms | 1.5 seconds |
| Common clinical reads | 500 ms | 1 second |
| Standard image opening | 1 second | 2 seconds |
| Dashboard | 1 second | 2 seconds |
| Standard financial report | 3 seconds | 6 seconds |
| Standard invoice PDF | 3 seconds | 6 seconds |

Additional targets:

| Metric | Proposed target |
|---|---|
| 3D chart rendering | At least 30 FPS, target 60 |
| Warm desktop launch | ≤ 3 seconds |
| Cold desktop launch with ready host | ≤ 6 seconds |
| Host readiness | ≤ 90 seconds |
| Reference-load API failure rate | ≤ 0.5% |
| Accounting recovery lag | ≤ 2 minutes during normal processing |
| Backup interactive latency overhead | ≤ 20% while retaining absolute budgets |
| Duplicate financial postings | Zero |
| Lost confirmed writes | Zero |

## Performance protocol

Apply frozen sections 21 and 32 under OD-40. T014 is a physical x64 baseline only. T047 qualifies commercial devices. Use Solo with 5,000 synthetic patients and two simultaneous staff as the reference. Include charts, files, appointments, ledger history and reports. Record deviations and all section 21 targets including launch, readiness, chart FPS, failure rate, backup overhead and recovery lag. Mark unavailable metrics explicitly.

Use synchronized automated Windows input and calibrated frame capture. Timestamp input to first expected visible frame and save initiation to first visible confirmation after authoritative commit. Correlate with server response and persisted readback. Reject optimistic indicators, uncorrelated clocks or missing frames. No browser rounds. Measure API timing separately.

Collect at least 1,000 valid samples per latency-sensitive workflow and configuration across three independent runs. Preserve raw intervals, device and OS, build hashes, workload, concurrency, calibration error, overhead, failures, exclusions and reasons. Report p50/p95/p99 and compare each workflow against section 21. Separate target misses from invalid evidence. Missing valid measurements block M1.

## Disposition

Require all cases, isolation and cleanup proof, exact diff, independent clinical, financial, privacy and security review and owner acceptance. Lost confirmed writes, duplicate financial effects or unresolved failures prevent a pass. Report blockers and limitations even on no-go. No automatic WP-02 start.
