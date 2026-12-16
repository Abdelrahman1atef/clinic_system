# WP-02 | The deployment profile and its guard set

Design for T016-01, 2026-12-17, written against master `fb6b2520`. This is what the first task on the prototype path implements. Status: **Proposed**. It consumes T015's evidence before it executes; the design does not.

Read with [availability-matrix.md](availability-matrix.md) §4.2, which lists the guards as they stand, and with [spec.md](spec.md) §3.2.

## 1. Why a profile and not a flag

`assertProductionSecretsAreSafe()` and `assertNoDeveloperSwitches()` (`server/src/config/env.ts:473-580`) are twenty-odd refusals, and every one of them is a shape check. None of them asks whether the thing it names is reachable, so a disconnected clinic can satisfy them all today by describing a monitor, a console and a certificate authority it does not have. That is the defect: the guards are satisfied by a lie.

The fix is not to relax them. It is to let an installation say what it *is*, and then hold it to the guards that belong to that shape. A hosted installation keeps every refusal it has today, unchanged. A local installation keeps the same safety intent with the local equivalents this document names.

**`DEPLOYMENT_PROFILE`**, one setting, two values: `hosted` (today's behaviour, and the default) and `local`. It is configuration and never `NODE_ENV`; `APP_ENV` stays exactly as it is, because it answers a different question (how strict to be about secrets) rather than what the installation is.

Four capabilities are derived from the profile and used by T017 as well as by the guards:

| Capability | `hosted` | `local` | Why |
|---|---|---|---|
| `console` | Mounted | Absent | The central console administers many tenants. A clinic has one. |
| `publicSite` | Mounted | Absent | Signup, leads and the bot check exist to acquire customers. |
| `einvoicing` | Enabled per provider | Off | ZATCA is an internet submission, and this build's only provider value is `sandbox`. |
| `heartbeat` | External monitor | Local file | A disconnected clinic has no monitor to ping, and the alert still has to exist. |

## 2. The guard matrix

Every refusal, what it is for, and what happens in each profile. "Keep" means the refusal is identical in both profiles.

| # | Refusal | Line | `hosted` | `local` |
|---|---|---|---|---|
| 1 | `DEV_QUICK_LOGIN` refused outside development | `:476` | Keep | Keep |
| 2 | `DEV_QUICK_LOGIN_ANY_ADDRESS` refused | `:477` | Keep | Keep |
| 3 | `DEV_TIME_TRAVEL` refused | `:478` | Keep | Keep |
| 4 | `NODE_ENV=development` refused with `APP_ENV` not development | `:479` | Keep | Keep |
| 5 | `MFA_ENFORCE_PRIVILEGED=false` refused | `:480` | Keep | Keep |
| 6 | `ALLOW_LOG_CHANNELS` / `ALLOW_LOCAL_ORIGINS` refused with `APP_ENV=production` | `:488` | Keep | Keep |
| 7 | `JWT_SECRET` too short or an example | `:493` | Keep | Keep, generated at install |
| 8 | `CLIENT_URL` required | `:496` | Keep | Keep: the clinic's own https address |
| 9 | `COOKIE_SECURE` must be true | `:499` | Keep | Keep: the local profile is https, not http |
| 10 | `REDIS_PASSWORD` required | `:502` | Keep | Keep: the local compose sets one |
| 11 | `CORS_ORIGINS` or `CLIENT_URL` required | `:505` | Keep | Keep |
| 12 | `CLIENT_URL` / `ADMIN_URL` must be https on a non-loopback host | `:508-512` | Keep | Keep for `CLIENT_URL`; `ADMIN_URL` only when `console` |
| 13 | `PLATFORM_JWT_SECRET` required | `:515` | Keep | **Only when `console`.** Absent console, absent secret |
| 14 | `ADMIN_URL` required | `:518` | Keep | **Only when `console`** |
| 15 | `PLATFORM_ALLOWED_IPS` required, and space-separated | `:521`, `:525` | Keep | **Only when `console`** |
| 16 | `PLATFORM_MASTER_KEY_FILE` required | `:529` | Keep | Keep: stored secrets are sealed with it in both profiles |
| 17 | `DATABASE_BYPASS_URL` required | `:532` | Keep | Keep: RLS bypass exists locally too |
| 18 | `BACKUP_HEARTBEAT_URL` required and `http(s)` | `:536` | Keep | **Local equivalent**: `BACKUP_HEARTBEAT_FILE`, a path the backup writes on success and the readiness check reads |
| 19 | `PUBLIC_CHALLENGE_SECRET` required | `:539` | Keep | **Only when `publicSite`** |
| 20 | Seller name, VAT, CR and address not placeholders | `:544-553` | Keep | **Only when `einvoicing`** |
| 21 | `EINVOICE_PROVIDER=sandbox` refused without the pilot flag | `:556` | Keep | Not reached: `einvoicing` is off |
| 22 | `PAYMENT_GATEWAY=sandbox` refused without the pilot flag | `:559` | Keep | Keep, and `none` is the local setting |
| 23 | `PAYMENT_WEBHOOK_SECRET` when a gateway is configured | `:562` | Keep | Keep, conditional on the gateway as today |
| 24 | `TLS_ASK_TOKEN` when `EDGE_MODE=caddy` | `:568` | Keep | Keep: the local edge is Caddy with a local authority |
| 25 | Channel providers must not be `log` | `:573-575` | Keep | Keep: `none` is the local setting |

The split across the twenty-five rows, counted from the table rather than asserted:

| Kind | Count | Rows |
|---|---:|---|
| Plain Keep, identical in both profiles | 17 | 1-11, 16, 17, 22-25 |
| Conditional on a capability | 5 | 13, 14, 15 (console), 19 (public site), 20 (e-invoicing) |
| Mixed: one refusal covering two settings with different answers | 1 | 12 (`CLIENT_URL` keeps, `ADMIN_URL` is conditional) |
| Not reached locally rather than changed | 1 | 21 (the provider guard is dead code when e-invoicing is off) |
| Given a local equivalent | 1 | 18 (the heartbeat becomes a file) |

Row 12 is worth keeping distinct because it is the only place where one refusal covers two settings whose answers differ per profile, and row 21 is worth keeping distinct because it is not a guard that changes but one that cannot be reached. None of the twenty-five is dropped.

## 3. What must not happen

Three failure modes to design against, because each one is a way this change could look right and be wrong.

1. **A profile branch that makes a hosted configuration stop being production-like.** `isProductionLike` (`:466`) decides whether the guard body runs at all. If a `local` branch can make that return false for a hosted configuration, every guard disappears at once. The test for this is a hosted configuration that must still produce every refusal in the fixture.
2. **A capability that is derived from the profile but used by a route that is still mounted.** T017 owns the routes, but the guards here and the mounts there must read the same capability value, not two copies of the same logic.
3. **A local profile that keeps the console's secrets to avoid touching the code.** That is the current situation with a different name, and it would leave a clinic holding credentials for a service it cannot reach.

## 4. The hosted baseline fixture

The check is a fixture, not a before-and-after comparison in the same tree, because a guard deleted for both profiles appears in neither set and the comparison passes.

`server/tests/architecture/env-guard-baseline.json`, captured at `fb6b2520` from a hosted configuration:

```json
{
  "captured_at": "fb6b2520",
  "profile": "hosted",
  "refusals": [
    { "setting": "JWT_SECRET", "reason": "too short or a known example value" },
    { "setting": "BACKUP_HEARTBEAT_URL", "reason": "required in production" }
  ]
}
```

**The test iterates, because one call cannot see more than one refusal.** Every guard throws, so a single run against a hosted environment yields exactly one pair - the first failure ends the function - and a fixture captured the same way would hold one entry and detect nothing. The shape that works:

1. Build a **valid** hosted environment that produces no refusal at all. That is the base case, and it is the test that catches a guard that has started refusing a configuration that used to work.
2. For each setting in the matrix, take a fresh copy of that valid environment, break **only that setting**, run `assertProductionSecretsAreSafe` and `assertNoDeveloperSwitches`, and record the single `(setting, reason)` pair that comes back.
3. Collect all twenty-five into a set and compare with the fixture as **sets in both directions**: a pair the fixture holds and the run does not is a guard that was deleted or weakened, and a pair the run produces that the fixture does not hold is a guard that was added or reworded. `reason` is matched as a stable phrase, so rewording a message is a deliberate fixture update rather than a silent pass.
4. The developer-switch refusals are in the same set, so a change that quietly allows `DEV_QUICK_LOGIN` in production fails by name rather than by omission.

Two traps in the code itself, both found by the reviewer, and both recorded here so the test does not fall into them:

- **`env.ts:495` and `:517` read `process.env.CLIENT_URL` and `process.env.ADMIN_URL` directly instead of reading `vars`.** A test that builds a configuration object without also setting those two on `process.env` silently misses two of the twenty-five, and the localhost refusal never fires. The test sets both on `process.env` for every case, or the two refusals are refactored to read `vars` first - the second is the better fix and belongs in this task.
- **`isProductionLike` is the gate for the whole body.** A case that breaks a setting while also making the configuration non-production-like gets no refusal at all, so every case asserts that the base environment is production-like before it breaks anything.

## 5. What changes, and where

| Change | Path |
|---|---|
| The profile setting, the four derived capabilities, and the guard matrix above | `server/src/config/env.ts` |
| The local heartbeat file path and the backup writing it | `server/src/config/env.ts`, `deploy/backup/backup.sh` |
| The baseline fixture and the comparison test | `server/tests/architecture/env-guard-baseline.json`, a new test beside it |
| The documented keys per profile | `deploy/env.production.example` |

No API contract changes. No migration. No route changes here: T017 mounts what the capabilities say.

## 6. Acceptance

1. A hosted configuration produces exactly the fixture's refusals, set for set, and a hosted configuration that stops being production-like fails the check rather than passing with an empty set.
2. A local configuration starts with no `PLATFORM_*` console secrets, no `PUBLIC_CHALLENGE_SECRET`, no seller details, no `EINVOICE_PROVIDER` and a heartbeat file instead of a URL, and refuses to start when the local equivalent is missing.
3. A local configuration with `console` forced on still requires the console's secrets, so the capability and the guard cannot drift apart.
4. `DEV_QUICK_LOGIN`, `DEV_TIME_TRAVEL` and `MFA_ENFORCE_PRIVILEGED=false` are refused in both profiles.
5. The twenty-five rows of §2 are each exercised by a named case, and the matrix in this document is the checklist: a row without a case is not implemented.

## 7. Open questions

- **The local heartbeat's consumer.** `BACKUP_HEARTBEAT_FILE` is written by the backup and read by readiness. Whether the clinic sees it before T036-02 (deferred, issue #151) is a decision for the prototype's run script: the file is enough for the smoke check, and the screen is not in the slice.
- **`ADMIN_URL` for a local profile.** With the console absent, is it unset or set to the clinic's own address? Recommend unset, so nothing in the configuration points at a service that is not there.
- **Whether `hosted` should be the default or the value must be explicit.** Recommend the default, so nothing about today's deployment changes until someone sets it.
