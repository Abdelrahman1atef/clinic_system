# The prototype scope: what is deferred, and what the first offline clinic needs

Written 2026-12-17 against master `fb6b2520`, on the owner's direction: strip what buys completeness, keep what prevents a disaster, prove one offline clinic day end to end, and come back to the precision one item at a time.

**Correction, 2026-12-20, against master `7f128a9b`.** The slice below is delivered, and one paragraph of it has since stopped being true: §6 said the product has "no installer, no service supervision, no updates". The installer, the service supervision and the Windows proof that runs both have since landed outside the slice - `desktop/installer/` with its elevated trust step, `deploy/windows/native/native-stack.ps1` with PostgreSQL, its services and their ACLs, and `desktop/windows/window-proof.ps1` proving the installed shell on a Windows runner. §6 is corrected in place below rather than deleted, and the per-package state is now in [the progress register](progress-register.md#work-package-state-20-december-2026). Nothing else in this document is changed: the deferrals, their issues and the re-entry condition all stand, and **WP-01's harness still has not run**.

Every deferred item below is a filed issue. Nothing is dropped: the issue is the record, and its re-entry condition is the same for all of them - when the prototype has proven an offline clinic day with backup and restore.

## 1. The line

Two different kinds of work were being treated as one:

- **Work that buys completeness.** Qualification, packaging, licensing, the commercial layer, the admin console, inventory, notifications, performance measurement, custody discipline, dashboards. Each is necessary to *sell* this product. None of them is necessary for a clinic to open, register a patient, book, invoice, take payment, back up and restore with no internet.
- **Work that prevents a disaster.** Encryption of the documents that leave the building, a guard against a backup that reports success while landing on the disk it exists to survive, a restore that has actually been performed, and a local installation that starts at all.

The first kind is deferred. The second kind is the prototype, and §5 says why each piece of it cannot move.

## 2. The prototype slice

One clinic, one machine, no internet:

1. The installation starts locally, with its own database, queue and storage, over trusted HTTPS on the clinic's own machine, and refuses to start only for reasons that are true offline.
2. A staff member signs in.
3. A patient is registered and found again.
4. An appointment is booked.
5. A visit is recorded and completed.
6. An invoice is issued with the correct number and amount.
7. A payment is taken and the balance is right.
8. The accounting source events post exactly once.
9. A backup runs to clinic-controlled media, encrypted, with the documents encrypted too.
10. That backup restores onto a clean machine, and the same patient, visit, invoice and payment are there.

Steps 1 to 8 are covered by the existing Linux harness, and the honest state of that harness matters: **it has never been executed since it was committed.** Its README says so in its first line, thirteen cases are implemented (POC-001 to POC-011, POC-014, POC-015), POC-012, POC-013 and POC-016 are `not_implemented` inside that range, and POC-017 to POC-023 come after it. The 2026-12-16 run was manual, against the source entry point. So the harness is what *will* evidence the slice rather than what already did, and four cases have been run by hand.

Steps 9 and 10 are what WP-05 adds. **The prototype is therefore a local profile plus a complete, encrypted, restored backup on top of a harness that exists but has never run - not a new product, and not a finished proof either.**

## 2b. Two tracks: web and desktop

The owner decided on 2026-12-17 that the product is **web and desktop, both sold, chosen per customer** - the web is updated and deployed
immediately, and the business model decides which a doctor gets. That is not a second product: the seam already exists as
`DEPLOYMENT_PROFILE=hosted|local`, and every guard in `server/src/config/env.ts` is built on it. One codebase, two deployment shapes.

**Both tracks share the code.** A feature that lands in the shared code is live on the web the same day; the desktop follows on a release.
So each task below is marked with the track that owns its *acceptance*, not with a separate implementation:

| Track | What it is | What it owns |
|---|---|---|
| **web** | `DEPLOYMENT_PROFILE=hosted`: Vercel and Render, a public certificate, a hosted backup target | the deployment path that exists today, the public CA and ACME (`deploy/modes/caddy.caddy`), and the hosted backup |
| **desktop** | `DEPLOYMENT_PROFILE=local`: one machine, no internet, its own CA and its own backup media | the local profile and its guard set, trusted HTTPS on that machine, the encrypted dump, the documents mirror, the same-device guard, the restore rehearsal |
| **both** | shared code, accepted on either shape | the clinical workflow itself (steps 1-8 of §2), the tenant-isolation checks, the recovery-point manifest |

The definition of the two tracks, and of the feature-and-container model behind them, is owned by
[`docs/feature079.md`](../../docs/feature079.md) §6.1.1; this section keeps only what the path itself needs.

**The work in the path below is desktop-only, and the web track is not blocked by it.** That sentence matters more than the rest of this
section: the ten days buy a clinic that runs offline and gets its data back. Nothing in it gates a web deployment, and nothing in it is
waiting on the desktop.

### What the web track owns that is currently unowned

Named rather than left as a hole:

- **A restore that has been performed on the hosted database.** T039-01 and T040-01 rehearse the local installation. Nobody has restored a
  hosted backup, and the hosted target is deferred (#158). A hosted clinic's backup is therefore as unproven as the local one was before
  this path - the rehearsal pattern transfers, the evidence does not.
- **The hosted backup itself** is deferred with WP-11 (#158). Until it lands, a hosted clinic has no backup at all, which is a larger gap
  than the local one this path closes.
- **The same-device guard has no hosted counterpart, and does not need one**: on the web the dump and the database are different services.
  The failure it prevents - a backup written to the disk it exists to survive - is a local-installation failure.
- **The local CA has a hosted counterpart that already exists**: `deploy/modes/caddy.caddy` with ACME and on-demand issuance, and
  `TLS_ASK_TOKEN`. It is unchanged by this path.

### The desktop shell

A Tauri shell around the same `https://clinic.local`, after the prototype, 3-4 days: WebView2 rather than Electron (megabytes, not 150 MB,
and no store or edition dependency), no second connection path to the server, and the real cost in code signing, per-machine updates and
installing the CA on first run. Filed as **#200** and kept out of the ten-day path. Whether the shell is the only way in or sits alongside
the browser is an open question for the owner; the recommendation is alongside, same server.

## 3. The prototype path

In order. Days are engineering days. Three rows are reduced from their register estimate and say so in the row: T017-01 is 4 in the register and 2 here, T038-01 is 6 and 2, T040-01 is 4 and 3. Four are the register's numbers. The eighth is a carve-out: T029 is one task for signed installation, trusted HTTPS and pairing, and only its HTTPS half is in the slice, because the guards refuse to start without it. It is carved out of **T029's scope**, not its estimate: WP-06 has no package documents yet, so there is no task-level estimate to take three days from.

| Order | Task | Track | What it delivers | Days |
|---|---|---|---|---:|
| 1 | WP-02 T016-01 | both | The deployment profile and the guard set, so a local installation satisfies the same safety intent as production without a network | 4 |
| 2 | WP-02 T017-01, reduced from 4 | both | The cloud-only routes refused in a local profile: the admin console, signup, payment and provider webhooks, domain verification. Nine outbound targets become six plus three that are absent | 2 |
| 3 | WP-06 T029-01, carved out of T029's scope | desktop | Local trusted HTTPS: a certificate authority on the clinic's own machine, a certificate for a real name, the edge serving it, and the machine trusting it. Without it nothing starts, because the guards refuse a non-`https` client address and `COOKIE_SECURE=false` | 3 |
| 4 | WP-05 T036-01 | both | The recovery-point manifest: tables, documents with hashes, configuration, key references, application version, migrations | 5 |
| 5 | WP-05 T071-01 | desktop | Local media target, encrypted dump, **encrypted documents mirror**, and the same-device guard | 6 |
| 6 | WP-05 T038-01, reduced from 6 | desktop | One age key pair in use at a time, held off the host, with a documented recovery step and a written rotation procedure (re-encrypt by hand; no hierarchy, no re-wrap) | 2 |
| 7 | WP-05 T039-01 | desktop | Clean-host restore, sessions invalidated, the restored installation read-only until rebinding is approved | 5 |
| 8 | WP-05 T040-01, reduced from 4 | desktop | One recorded rehearsal: back up a clinic day, restore it, compare the numbers | 3 |
| | **Total** | | | **30** |

**One prerequisite is restated, and the restatement is the decision.** T036-01's register row needs WP-02 T019 and T118, and both are deferred (#144, #145). The manifest it delivers enumerates what exists — tables, documents with hashes, configuration, key references, application version, migration history, pending external operations — and needs neither T019's diagnostics surface nor T118's export classification. Its prerequisite is therefore WP-02 T016-01 (which fixes where configuration lives) and the backup script's file set. The alternative was to bring T019-01 (4 days) and T118-01 (3) into the slice to satisfy a prerequisite a manifest does not use, which is seven days for nothing. If that judgement is wrong, the cost of being wrong is those seven days, and it surfaces when the manifest cannot name something it needs.

Two things that cost no engineering days and must not be forgotten in the script:

- **The accounting book has to be activated**, or the invoice and payment in steps 6 and 7 post nothing (issue #129). The prototype's run script does that as a setup step, and the evidence shows the postings.
- **The prototype runs `APP_ENV=production` with a local profile**, not `APP_ENV=staging`. Staging is the escape hatch that makes the guards stop checking, and a prototype running on it would prove nothing about the profile a clinic will actually use.

What is reused rather than rebuilt: the compose topology, `GET /health/ready`, the existing backup and restore scripts, the rehearsal harness, the CI tenant-isolation tests, and the WP-01 Linux harness for POC-001 to POC-023.

## 4. What is deferred, by package

Thirty-six issues: thirty-three filed 2026-12-17 in the first pass, two more the same night when the path was closed against the keep-list (T016-02 and T125-02, neither in the path and neither in a deferral), and the desktop shell (#200) when the owner decided on 2026-12-17 that the product ships as web and desktop, both sold.

| WP | Deferred | Why, in one line | Issue |
|---|---|---|---|
| WP-01 | T014, POC-024 | Measures a build the prototype will still change | #142 |
| WP-02 | T018, T121 | One process owns every scheduler locally, so there is no second owner to separate | #143 |
| WP-02 | T019 | The clinic needs to work offline, not to explain why it does not | #144 |
| WP-02 | T118 | No new model and no data leaving the installation | #145 |
| WP-02 | T127 | One clinician at one workstation; concurrent-edit recovery comes back first | #146 |
| WP-02 | T016-02 | One installation and one Redis, so no second namespace to collide with and no old queue to drain | #182 |
| WP-02 | T125-02 | The sign-off needs T018-01, T019-01 and T020-01, none of which is in the slice | #183 |
| WP-03 | T062, T063, T064, T128 | Qualification and packaging rights, not a working clinic | #147 |
| WP-04 | T031, T132 | Existing local credentials are enough until the product is sold | #148 |
| WP-05 | T038-02 | Rotation, dual authorization and custody drills are discipline for a sold installation | #149 |
| WP-05 | T126 | Cannot close before the edition question, and the backup is encrypted regardless | #150 |
| WP-05 | T036-02 | Freshness reporting is the layer above a timestamped manifest | #151 |
| WP-05 | T071-02 | The guard stays; the screen that explains it and the retention rework do not | #152 |
| WP-06 | T023, T024, T026-T028, T030, T074-T076, T133, T134 (T029-01 is carved out into the prototype path) | An installer buys distribution, not a working clinic | #153 |
| WP-07 | T065-T070, T129, T130 | One clinic with everything on needs no catalogue or grants | #154 |
| WP-08 | T033-T035, T086, T120, T131 | A prototype that never leaves its machine needs no licence | #155 |
| WP-09 | T032, T083-T085, T090, T091 | A control plane for many customers is the opposite of one offline clinic | #156 |
| WP-10 | T087-T089 | Releases, support and revenue reporting need the console first | #157 |
| WP-11 | T037, T072, T073 | There is no cloud to back up to, and the local copy is the one that matters | #158 |
| WP-12 | T077-T080 | One branch, and growth changes nothing about an offline day | #159 |
| WP-13 | T081, T082 | A view over data the prototype already stores | #160 |
| WP-14 | T092-T097, T119 | Native notifications are how it feels finished, not how it works | #161 |
| WP-15 | T098, T122 | Inventory is an extension product; the slice moves no stock | #162 |
| WP-16 | T099-T103, T137 | The whole inventory subsystem, the largest extension in the plan | #163 |
| WP-17 | T104-T106 | Sits on WP-16's warehouses | #164 |
| WP-18 | T107-T112, T123 | Needs WP-15 to WP-17, and the slice buys nothing | #165 |
| WP-19 | T113-T115 | An extension with no role in the slice | #166 |
| WP-20 | T116 | A contract for future work | #167 |
| WP-21 | T041-T043, T045, T047-T050 | Commercial release gates; the tenant-isolation checks stay in CI | #168 |
| WP-22 | T051-T055 | A pilot needs a product to pilot; the runbooks are the first piece back | #169 |
| WP-24 | T138-T141 | The prototype is set up by hand | #170 |
| WP-25 | T142-T144 | Assumes a customer relationship that does not exist yet | #171 |
| WP-26 | T135, T136 | There is no control plane | #172 |
| WP-27 | T021, T022, T025 | A browser is enough; the shell decision follows a working product | #173 |
| WP-27 | The desktop shell itself (Tauri, 3-4 days) | Decided 2026-12-17: web and desktop, both sold. It lands after the prototype, and §2b keeps it out of the ten-day path | #200 |
| WP-28 | T044, T056-T060 | Future work, and §6.3 forbids a second authoritative clinical database | #174 |

Kept and not deferred, task by task and not by package: WP-02 **T016-01** and **T017-01** (T016-02 is #182 and T125-02 is #183), plus a hosted smoke check; WP-02 T125-01, already delivered as `availability-matrix.md` in #139; WP-03 T061 (already delivered); WP-06 T029-01, the HTTPS half of T029; WP-05 T036-01, T038-01 reduced, T039-01, T040-01 reduced and T071-01; WP-23's register minimum; WP-21's tenant-isolation substance through the existing CI suite.

## 5. What cannot be cut, even though it is expensive

Stated plainly, because it is easier to argue now than after a date is promised.

1. **The encrypted documents mirror (WP-05 T071-01).** `deploy/backup/backup.sh:115` copies `/uploads` to the backup target with no encryption while the database dump beside it is encrypted. On a clinic's own USB disk that is patient documents in the clear, and it looks protected. This is a leak, not a refinement.
2. **The same-device guard (WP-05 T071-01).** Without it, a detached disk whose mount point still exists makes rclone write the backup onto the primary disk, exit 0 and report success. The only copy then sits on the disk the backup exists to survive. That is a false success, and a false success is worse than a failure.
3. **The deployment profile and its guard set (WP-02 T016-01).** Today `assertProductionSecretsAreSafe()` refuses to start without a backup heartbeat address, the central console's secrets and address, a public-HTTPS client address and a non-sandbox e-invoice provider. Without this task the "prototype" is a hand-edited `APP_ENV=staging` stack, which is a different system from the one a clinic would run, and the evidence would not transfer.
4. **A restore that has actually been performed (WP-05 T039-01 and T040-01).** A backup nobody restored is a hope. The rehearsal is three days and it is the only thing that turns the other three into evidence.
5. **The tenant isolation checks that already exist.** They cost nothing because they run in CI today, and a clinic's patient data crossing an organization boundary is the one failure that ends the product.
6. **Trusted HTTPS on the clinic's own machine (WP-06 T029-01).** `assertProductionSecretsAreSafe` refuses a non-`https` `CLIENT_URL` and requires `COOKIE_SECURE=true`, so an installation cannot start without a certificate. The first draft of this path left it out and the slice could not run; the task is now row 3 above. It is three days, not the whole of T029: no signed installer, no pairing, no firewall work. The shape it shipped in is `deploy/modes/local.caddy` (Caddy's own CA, no ACME, no on-demand issuance), `deploy/local/trust-root.sh` and `deploy/local/start.sh`, with the five acceptance points and the Windows trust step written down in `deploy/local/README.md`. The one requirement this path did not originally account for: the clinic's name has to resolve on that machine, because the guards refuse a loopback client address - so the hosts entry is part of the installation and the refusal names it.

Two more that are not cut but are named as the first things back, because a real clinic will meet them before it meets anything else on the deferred list: **T127**, the moment a second receptionist edits the same record, and **T052's runbooks**, the moment something goes wrong and there is nobody to call.

## 6. What the prototype does not claim

It is not distributable, and the reason is narrower than it was on 17 December. The installer exists (`desktop/installer/`, NSIS, per-machine, with the elevated trust step), the services exist (`deploy/windows/native/native-stack.ps1` installs PostgreSQL 16, its service, the API and worker accounts and their ACLs), and `desktop/windows/window-proof.ps1` proves the installed shell on a Windows runner - nine steps green on `0a11561b`, eleven on `bfef89ec` (the proof's own numbered steps, not the job's workflow steps). What still makes it undistributable is everything else a sold installation needs and none of it exists: **no updates, repair or rollback** (there is no updater in the tree), and **no pairing**. Code signing was one of these and is not any more: on 2026-12-27 the owner deleted it as a condition, and the join path carries a fingerprint of the host's own certificate in the pairing code, so a second device pins what it is given instead of verifying a chain it cannot reach. It is still required for **updates** - `trust.ts` refuses one without a certificate - and that is a different gate from pairing. It is not licensed or sellable. It does not encrypt live data at rest, which §19.6 says is necessary for distribution. It has no cloud backup, so a clinic that loses the machine and its media has nothing. It has no native notifications. It is not performance-qualified. And "runs on Windows 10 and 11 in any edition" is still the product's commitment rather than a measurement: one machine, Windows 11 Home, has been measured.

Saying that here is the point of the exercise. The prototype proves one thing well - a clinic can run a day with no internet and get its data back - and every one of those sentences above is an issue with a number.
