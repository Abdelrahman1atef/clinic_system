# WP-06 slice 1 | Plan

Companion to [spec.md](spec.md). Written against master `cb69bc7e`. Nothing here authorizes a source change until the pull request that carries it is approved.

## 1. Where the code goes, and why

| Piece | Home | Why there |
|---|---|---|
| The gate itself | `server/src/cli/update/verify.ts` (new folder) | It reads a package, the installed version, the applied migrations and a certificate. The recovery service already owns the machine's own state (`Recovery\state.json`); this does not touch it. A new folder rather than an edit to `server/src/recovery/`, so the local-installation lane and this one cannot collide. |
| The command | `server/src/cli/update/cli.ts`, built to `dist/cli/update/cli.js` | Same shape as `bootstrap.js` and `clinic-recovery.js`: the installer runs `node`, not PowerShell logic, for anything with branching. |
| The elevated Windows entry point | `deploy/windows/update/verify-update.ps1` (new folder) | The installer's `nsExec` already calls PowerShell files from `$INSTDIR\resources`; this is the one the setup will call. It sets the paths, calls the CLI, and translates the exit code into one line for the person reading the box. |
| The layout | unchanged | `Updates\` and `Versions\` already exist in `server/src/deploy/windows-layout.ts:28,41`. |

## 2. The mechanism, step by step

1. **Read the package.** `<Updates>\<version>\manifest.json` and the installer it names. Missing file, unreadable JSON, or a schema the gate does not recognise → exit `4`.
2. **Verify the manifest's signature first.** `manifest.json.sig` is a detached PKCS#7 over the manifest's bytes. Verified with .NET's `SignedCms` (no module needed, for the reason `native-stack.ps1`'s digest helper records). A manifest that does not match its signature is never read for facts.
3. **Verify the installer's Authenticode signature** with `Get-AuthenticodeSignature`, and compare the signing certificate's thumbprint to the one in `Configuration\update-trust.json`. **No file → refusal.** A signature that is `NotSigned`, `HashMismatch`, `NotTrusted` or `UnknownError` → refusal, each with its own message.
4. **Read the machine.** Installed version from `Configuration\installation.json`, which the setup writes when it installs (`{"version": "<the shell's version>", "installed_at": "<iso8601>"}`), falling back to the shell's `resources\app\package.json` when that record is absent — **not** the installation's own `package.json`, which is what this step said first: every `package.json` in that tree is a build artefact of something else (the server's says `1.0.0`, the shell's `0.1.0`) and neither is a statement about what was installed, and reading the server's makes the gate refuse every correct update as older than the installation. Amended 2026-12-22 after the first Windows proof read `1.0.0` off an installation of `0.1.0`. Applied migrations from `_prisma_migrations`; free space from the drive holding `Updates\`; the trust epoch from the same trust file.
5. **Compare.** Product and version must be this product, and newer than the installed one. The installed migration set must equal **one of the sets** in `schema.from` (`string[][]`) — not a prefix of one, not a range: the applied history is a set of names, and a set that equals none of them is the "mixed or unknown schema" refusal.
6. **Answer.** `0` accepted, `3` refused (the machine is not ready), `4` the package is wrong. Nothing outside `Updates\` is written, nothing is stopped.

## 3. The trust file

`C:\ProgramData\Kelancare\Configuration\update-trust.json`:

```json
{ "epoch": 1, "certificate_thumbprints": ["<sha1 hex>"], "require_signature": true }
```

`require_signature` exists so the value is written down and read, not assumed: a `false` here is refused by the gate as a configuration fault rather than honoured, because the plan requires signed updates and a switch that turns that off is a switch somebody will turn off.

## 4. Tests, at every layer

| Layer | Test | What it proves |
|---|---|---|
| Unit (jest, no database) | `server/tests/update/verify.test.ts` | Every refusal in `spec.md` §4.3 as a pure function of a fixture package and a fixture machine: missing manifest, digest mismatch, unsigned, untrusted, epoch, unknown version, incompatible schema set, mixed schema, space. |
| The command | the same suite, one case per exit code | `0`, `3` and `4` are distinguishable and stable — a script that reads only "non-zero" would treat "not set up" and "hostile package" the same. |
| Windows, in the installer's own job | `windows-installer.yml`, a new step after the build | A real package directory, a real self-signed certificate added to `TrustedPublisher` on the runner, and the four outcomes: signed-and-trusted accepted; unsigned refused; signed-by-another-key refused; manifest edited after signing refused. **The unsigned case must be run on a machine with no trust file at all**, because that is the state every clinic machine is in today. |
| The existing lanes | unchanged | Nothing in the installer's current path changes in this slice, so the install lanes must stay green without a change to their assertions. |

## 5. What could go wrong, and what catches it

| Failure | Caught by |
|---|---|
| The gate is written but nothing calls it | The Windows step runs the same script the setup will call, by path. A gate with no caller is the folder-page bug again. |
| A refusal is softened to a warning by a later edit | Each refusal is a test case with its own exit code and its own sentence; the "no certificate" case asserts exit `3`, not "not 0". |
| The positive case is never exercised because no certificate exists | The Windows step mints a self-signed certificate and trusts it for the length of the run. Without that, "accepted" is a code path no run has taken. |
| The trust file is absent on every real machine | That is the intended state today: absent → refuse. The spec says so, the acceptance test asserts it, and the PR body says the trial build is unaffected because it has no update path. |

## 6. Estimate and order

| Step | Estimate |
|---|---|
| The manifest reader and its refusals (pure functions, unit-tested) | half a day |
| The signature checks, both of them | half a day |
| The command and its exit codes | two hours |
| The PowerShell entry point and the installer's wiring | two hours |
| The Windows step, including the self-signed certificate | half a day |

Order: manifest reader → signature checks → command → Windows step. The installer's call to the gate is added in slice 2, when there is something to apply; slice 1 proves the gate from the job, not from the setup.
