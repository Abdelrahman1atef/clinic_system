# WP-06 slice 1 | Tasks

Companion to [spec.md](spec.md) and [plan.md](plan.md). Order is the order they can land; each is one commit and the first four are one pull request.

| # | Task | Files | Test | Done when |
|---|---|---|---|---|
| 1 | The manifest's shape and its reader, including every "the package is wrong" refusal | `server/src/cli/update/manifest.ts` | `server/tests/update/manifest.test.ts` | A missing file, unreadable JSON, a digest that does not match, and a manifest the reader does not recognise as a kelancare manifest at all each give exit `4` with their own sentence. **A well-formed manifest for another product is not this task's refusal**: it is A6, exit `3`, and it belongs to task 3's comparison |
| 2 | The two signature checks: the detached manifest signature (missing, unreadable or non-matching → `4`), then the installer's Authenticode signature against the configured thumbprint | `server/src/cli/update/signature.ts` | `server/tests/update/signature.test.ts` | A missing manifest signature, an unsigned installer, an untrusted signer, `HashMismatch`, and a manifest edited after signing each give exit `4`; no trust file gives exit `3` |
| 3 | The machine facts: installed version, applied migrations, free space, trust epoch | `server/src/cli/update/machine.ts` | `server/tests/update/machine.test.ts` | An applied migration set that equals none of `schema.from`'s sets gives the mixed-or-unknown refusal (`3`); a package for another product or the same version gives A6 (`3`); a package signed under an older trust epoch gives A9 (`4`) |
| 4 | The command, its flags and its three exit codes | `server/src/cli/update/cli.ts` | `server/tests/update/cli.test.ts` | `verify --package <dir>` answers `0`/`3`/`4` and prints exactly one line |
| 5 | The elevated entry point the setup will call | `deploy/windows/update/verify-update.ps1` | the Windows step in 6 | Called with a package path, it prints the CLI's line and exits with its code |
| 6 | The Windows proof: four packages, one self-signed certificate, and the no-trust-file case | `.github/workflows/windows-installer.yml` | itself | Signed-and-trusted accepted; unsigned, signed-by-another-key and edited-manifest each refused with their own message; a machine with no trust file refuses a correctly signed package too |
| 7 | The trust file's shape, written down and validated rather than assumed | `server/src/cli/update/trust.ts` | `server/tests/update/trust.test.ts` | `require_signature: false` is refused as a configuration fault, not honoured |
