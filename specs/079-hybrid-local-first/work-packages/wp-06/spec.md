# WP-06 slice 1 | The update path refuses what it cannot verify

Draft downstream specification, 2026-12-22. Written against master `cb69bc7e`. The [frozen master](../../master-plan-r3.md) §§7.5, 7.6, 29 and 32, the [central register](../../progress-register.md) and the [package prompt](../../agent-prompts/WP-06-windows-installer-and-updates.md) govern this package. This file covers **the first slice of WP-06 only**; the rest of the package is specified when its slice comes up.

**Status: Proposed.** Authority: the owner lifted the prototype gate and asked for the signing, update and repair group first. Specification only; nothing here authorizes a source change.

## 1. Objective and boundaries

**Business value.** An installer is a product somebody runs once. An update is a thing that reaches every clinic that already has the product, on a machine holding the only copy of their patients. The plan requires signed installation and updates (§7.5) and it requires the clinic's data to survive an update that goes wrong (§7.6). Both of those start with one question the product cannot answer today: **is the thing in `ProgramData\Kelancare\Updates` the update it claims to be, and is this machine allowed to run it?**

This slice answers that question and nothing else. It decides **yes or no, before anything is stopped, backed up or replaced**. Every later slice — backup before migration, phase markers, repair, rollback — is written as if this gate has already run and said yes.

**Master trace.** Tasks T029 (signed installation), T030 (updates, repair, uninstall, rollback), T133 (signing trust). Gaps: G17 (installation and lifecycle, P0), G19 (trusted local access, P0), G28 (upgrade and support windows, P1), G80 (signing and backup key lifecycle, P0). Suites: OPS-05, SEC-04, SEC-07. Requirements: FR-002, FR-012, FR-016, FR-092, FR-093.

**Included.**
- The shape of an update package: what a package in `Updates\` must contain, and where each fact comes from.
- The **manifest**: the version, the schema range it can migrate from, the trust epoch, and a digest for every file it would install.
- The **signature gate**: an Authenticode signature verified against a configured certificate, and the rule that **no certificate configured means no update applies**.
- The **compatibility gate**: this version's schema and data must be one the package declares it can start from, and an unknown or mixed version is refused rather than guessed at.
- The refusals, each with its own message, and the rule that a refusal writes nothing outside `Updates\` and leaves every service running.

**Excluded, and named so nobody assumes them.**
- Applying the update: stopping services, the pre-migration backup, phase markers, migration, restart, readiness. That is slice 2.
- Repair and rollback, including the never-restore-over-a-live-database rule. Slice 3.
- Producing the signing certificate, its trust chain, rotation, offline verification and compromise response (T133). Slice 1 consumes a certificate and refuses without one; it does not create the authority.
- The version support matrix, end-of-life notices and compatible upgrade paths (T134).
- Windows edition qualification (T074), failure-condition testing (T075).

**Release boundary.** This slice ships no behaviour a clinic sees on a working installation: with no update package present, nothing runs. It ships the gate that makes every later slice safe to write.

## 2. Existing implementation

Verified in this repository at `cb69bc7e`. This slice extends a layout that already exists and adds no new directory.

| Fact | Where |
|---|---|
| `ProgramData\Kelancare\Updates` exists, and its purpose is written down as "downloaded installers waiting to be applied" | `server/src/deploy/windows-layout.ts:41` |
| `Program Files\Kelancare\Versions` exists, "each installed version side by side, so an upgrade can roll back" | `server/src/deploy/windows-layout.ts:28` |
| The installer already writes a UTF-16LE file for a path that must not cross a command line, and reads it back refusing undecodable text | `desktop/installer/installer.nsh` (the install-root file), `deploy/windows/setup/install-host.ps1` |
| A CLI pattern already exists beside the recovery service, invoked by the installer and by the service | `server/src/cli/clinic-recovery.ts`, `deploy/windows/recovery/` |
| The version the installer carries is `desktop/package.json`'s `version` (0.1.0), and the schema is the applied migrations under `server/prisma/migrations` | `desktop/package.json`, `server/prisma/migrations/` |
| `Get-AuthenticodeSignature` is present on every supported Windows and needs no module, which matters for the same reason `Get-FileHash` did | `deploy/windows/native/native-stack.ps1` (the digest helper's comment) |

## 3. Users and permissions

| Who | What they can do |
|---|---|
| The clinic's Owner | Sees, in the app, that an update is available and what it is. Cannot apply it from a browser session in this slice. |
| The installer, elevated | Copies a package into `Updates\`, runs the gate, and reads the verdict. |
| The update CLI | Reads the package and the machine; writes nothing outside `Updates\`. |
| Anyone else on the machine | Cannot write `Updates\` — the directory is the installer's, and the permissions already say so (`windows-layout.ts`). |

## 4. Contracts

### 4.1 The package

`ProgramData\Kelancare\Updates\<version>\` holds:

| File | What it is | Required |
|---|---|---|
| `KelanCare-Setup-<version>.exe` | The signed installer for that version | yes |
| `manifest.json` | The facts below | yes |
| `manifest.json.sig` | Detached PKCS#7 signature over `manifest.json` | yes |

`manifest.json`:

```json
{
  "product": "kelancare",
  "version": "0.2.0",
  "schema": {
    "from": [
      ["20261221150000_challenges", "20261222040000_limit_notice_claims"],
      ["20261222040000_limit_notice_claims"]
    ],
    "to": "20261230090000_inventory"
  },
  "trust_epoch": 1,
  "installer": { "file": "KelanCare-Setup-0.2.0.exe", "sha256": "<hex>" },
  "released_at": "2026-12-30T09:00:00Z"
}
```

`schema.from` is a list of **migration sets**, and the installation's applied history must equal one of them exactly. A set, not a range, because the applied history is a set of names and comparing them as versions would be an invention; a list of sets, because a clinic may have installed at a version that carried more migrations than the one before it, so "can start from" is more than one set. `string[][]`, and no implementer has to guess.

### 4.2 The verdict

The gate answers with one line and one exit code:

```
kelancare-update verify --package "C:\ProgramData\Kelancare\Updates\0.2.0"
REFUSED  no signing certificate is configured on this machine, so no update can be applied
exit 3
```

Exit codes, one rule and every row below obeys it:

- **`0`** — accepted.
- **`4`** — **the package cannot be trusted.** Anything about the package's own authenticity or integrity: no signature, a signer this machine does not trust, a manifest that does not match its signature, an installer that does not match its digest, a signature under an older trust epoch. This is a package nobody should install, from any machine.
- **`3`** — **the package is trustworthy, and this installation cannot take it.** Anything about this machine or this database: no certificate configured to verify against, a different product or version, a schema the package cannot start from, a schema that matches no version, not enough space. The same package, on a prepared machine, would be accepted.

The distinction is the whole point of having two: a caller that reads only "non-zero" treats a hostile package as a setup problem, and a support person who reads "not ready" for a forged package sends the clinic to look at their disk space.

### 4.3 The refusals

| Refusal | Code | Message, in the words the person reading it needs |
|---|---|---|
| Manifest signature missing or unreadable | `4` | `the update package's manifest is not signed, and this machine only applies signed updates` |
| Manifest changed after signing | `4` | `the update package's manifest does not match its signature` |
| Package not signed | `4` | `the update package carries no signature, and this machine only applies signed updates` |
| Signature not trusted | `4` | `the update package is signed, but not by a certificate this machine trusts` |
| Installer digest wrong | `4` | `the installer in the update package is not the one its manifest describes` |
| Trust epoch older | `4` | `the update package was signed under an older trust epoch than this machine accepts` |
| No certificate configured | `3` | `no signing certificate is configured on this machine, so no update can be applied` |
| Unknown product or version | `3` | `the update package is for <product> <version>, and this installation is kelancare <version>` |
| Schema not compatible | `3` | `this installation's database is at <migration>, which this update cannot start from` |
| Mixed or unknown schema | `3` | `this installation's database does not match any version this product can update from` |
| Not enough space | `3` | `this machine has <n> GB free, and the update needs <m> GB` |

## 5. Behaviour

1. The gate reads the package directory and the manifest. A missing file, an unreadable manifest or a digest that does not match is exit `4` and nothing else happens.
2. It verifies `manifest.json.sig` against `manifest.json` **first** — a missing, unreadable or non-matching signature is exit `4` with its own sentence — and the Authenticode signature of the installer **second**. A package whose manifest does not match its signature is never read for its facts.
3. It reads the machine: the installed version, the applied migrations, the free space, and the configured certificate and trust epoch.
4. It answers `0` or a refusal. **It writes nothing outside `Updates\`, it stops nothing, and it starts nothing.**
5. With no certificate configured, every package is refused. This is the deliberate rule: an update path that runs unsigned is the same hole as a check nobody reads.

## 6. What this does not prove, said out loud

- That a signed package applies cleanly. That is slice 2's, and it is where the backup and the phase markers are.
- That an update that fails can be undone. Slice 3.
- That the certificate is the clinic's own and was issued under a chain worth trusting. T133, and a decision the owner has not taken yet.
- **That the accepted case proves trust rather than the code path.** The only accepted run is on a runner whose certificate the test mints for itself: no chain to a real authority, no revocation check, no timestamp, no expiry. It proves the gate reads a signature and compares a thumbprint. It does not prove the certificate a clinic will one day have is worth trusting, and the acceptance table says so in row A11.

## 7. Open decisions

| Decision | Owner's answer needed for |
|---|---|
| Where the certificate and the trust epoch live (`Configuration\update-trust.json` is the proposal) | The exact file, before slice 2 reads it |
| Whether an update may ever apply without a certificate on a machine that has never had one | Whether the trial build's "no update path" stays the only unsigned state |
| Which Windows editions must be supported (T074) | Whether the gate's checks are the same on all of them |
