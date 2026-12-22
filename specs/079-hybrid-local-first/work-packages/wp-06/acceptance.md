# WP-06 slice 1 | Acceptance

Companion to [spec.md](spec.md) and [plan.md](plan.md). Each row is a case a run must take, with the exit code and the sentence it must print. **"Refused" means exit `3` or `4` and no change to the machine** — not a warning, and not a message followed by doing it anyway.

The two codes, once, and every row below obeys it: **`4` is the package cannot be trusted** (its own authenticity or integrity is wrong, on any machine); **`3` is the package is trustworthy and this installation cannot take it** (the machine or the database is not in the state it needs).

## The gate

| # | Machine | Package | Exit | Sentence |
|---|---|---|---|---|
| A0 | trust file, one thumbprint | `manifest.json.sig` deleted | `4` | `the update package's manifest is not signed, and this machine only applies signed updates` |
| A1 | no `update-trust.json` | correctly signed, compatible | `3` | `no signing certificate is configured on this machine, so no update can be applied` |
| A2 | trust file, one thumbprint | unsigned installer | `4` | `the update package carries no signature, and this machine only applies signed updates` |
| A3 | trust file, one thumbprint | signed by a certificate not in the file | `4` | `the update package is signed, but not by a certificate this machine trusts` |
| A4 | trust file, one thumbprint | manifest edited after signing | `4` | `the update package's manifest does not match its signature` |
| A5 | trust file, one thumbprint | installer replaced, manifest untouched | `4` | `the installer in the update package is not the one its manifest describes` |
| A6 | installed 0.1.0 | package for another product, or version 0.1.0 itself | `3` | `the update package is for <product> <version>, and this installation is kelancare 0.1.0` |
| A7 | database at a migration the package does not name | compatible version | `3` | `this installation's database is at <migration>, which this update cannot start from` |
| A8 | database whose applied set equals none of `schema.from`'s sets — including a strict prefix of one of them | compatible version | `3` | `this installation's database does not match any version this product can update from` |
| A9 | trust epoch 2 | package signed under epoch 1 | `4` | `the update package was signed under an older trust epoch than this machine accepts` |
| A10 | 2 GB free | package needing 6 GB | `3` | `this machine has 2 GB free, and the update needs 6 GB` |
| A11 | trust file, thumbprint matches | correctly signed, compatible | `0` | `ACCEPTED  kelancare 0.2.0 can be applied to this installation` |

**A11 proves the code path, not the trust.** The certificate is one the Windows step mints for itself: no chain to a real authority, no revocation check, no timestamp, no expiry. What it shows is that the gate reads a signature and compares a thumbprint; what it cannot show is that a certificate a clinic will one day hold is worth trusting. That is T133, and nobody should read a green A11 as "signing is covered".

## What every refusal must also be true of

| # | Property |
|---|---|
| B1 | No service was stopped: `Get-Service clinic-api`, `clinic-worker`, `clinic-gateway` and the PostgreSQL service are in the state they were in before the run. |
| B2 | Nothing outside `Updates\` was written: the modification times of `Database\`, `Configuration\`, `Secrets\` and the installation directory are unchanged. |
| B3 | The sentence is the only thing on stdout. A person pastes it into a message to support; a stack trace is not a sentence. |
| B4 | The exit code distinguishes "this machine is not ready" (`3`) from "this package must not be trusted" (`4`). A caller that only reads "non-zero" is a caller that will treat a hostile package as a setup problem. |

## The configuration that must not be honoured

| # | Case |
|---|---|
| C1 | `require_signature: false` in `update-trust.json` is refused as a configuration fault. The plan requires signed updates (§7.5); a switch that turns that off is a switch somebody turns off. |

## What this slice does not accept

Applying an update, backing up before a migration, phase markers, repair, rollback. Those are slices 2 and 3 and their acceptance lives with them. This slice is accepted when **A0–A11**, B1–B4 and C1 pass on a Windows runner, and when the existing install lanes are green with no change to their assertions.
