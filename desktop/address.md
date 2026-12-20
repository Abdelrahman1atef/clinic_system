# The clinic's address: where it came from, what depends on it, and what changing it would cost

**The short version, for anyone tempted to treat the address as cosmetic: it is not. The API refuses a loopback origin
(`server/src/config/env.ts:524`), because a passkey's relying party needs a stable name - so a local installation has to serve a name at all. The
shell then compiles that name in, for a separate reason (the one unverified certificate read). A clinic does not need a memorable domain; it does
need a name.**

Written 2026-12-18 at the owner's instruction, after he decided the domain is not important right now ("it was mainly so a clinic's system looks
distinctive") and asked for everything that depends on it to be recorded so nothing old breaks later. **This is a record, not a plan**: nothing here
is scheduled, and no code changed to write it. Updated 2026-12-19 when the shell moved from Tauri to Electron: the paths changed, the reasoning
did not.

## 1. Where the requirement came from

It came from **two different needs that both landed on the same value**, and only one of them is about looking distinctive.

**(a) The API refuses a loopback origin, so a local installation must serve a name.** `server/src/config/env.ts:524` `placeholderOriginProblem`
refuses `localhost`, `*.localhost`, `127.*` and `[::1]` for `CLIENT_URL` (audit C7-27). The reason is in
`specs/079-hybrid-local-first/work-packages/wp-02/profile-design.md:148`: a passkey's relying party needs a stable name, and "one clinic, one
machine" invites exactly the address that is refused. That record says the local installation serves `https://<name>` (for example
`https://clinic.local`), the name resolves on that machine, and the certificate names it - and that delivering that certificate is WP-06 T029-01.

**(b) The shell compiles that name in.** `scripts/embed-address.mjs` is where the address enters the packaged app, and it refuses a build without
one. Two reasons are given for the window's rule in `src/main.js`: a window that can be sent to another origin is "a browser with no address bar",
and there is to be no second connection path to the server.

**(c) The reason that still stands is neither of those.** It is `src/ca.js`: the shell makes exactly one request with certificate verification off
(the read of the local authority's root, over the connection that root is meant to make trustworthy), and `installer/trust-root.ps1.in` makes the
same one during the install. A configurable address would let anyone who can write that file point the unverified fetch at their own server and
offer their own root, leaving only a human comparing two SHA-256 strings in the way.

**So: (a) is a real requirement and is about security, not looks; (b) is a design choice made in #200/T021; (c) is the part of (b) that would be
expensive to give up.** If the owner's "the domain is not important" means "a clinic does not need a memorable domain", nothing here changes -
`clinic.local` already is the unremarkable default. If it means "no name at all", then (a) blocks it before the shell is involved.

## 2. Everything that depends on it today

| What | Where | How it depends |
| --- | --- | --- |
| The build refuses without it | `scripts/embed-address.mjs` | `CLINIC_ADDRESS` required, normalized by the node script, refused if not `https` with an origin and no path |
| The address rules | `scripts/address.mjs`, `tests/address.test.mjs` | The one rule set; the build step calls this file rather than re-implementing it |
| The compiled value | `src/generated/address.json`, `src/address.js` | Written by the build step; `src/address.js` reads it and refuses to start when this build has none |
| The window's origin allow-list | `src/main.js`, `src/navigation.js` | `ADDRESS` from `src/address.js` is the only origin the window may stay on; everything else goes to the system browser |
| The one unverified fetch | `src/ca.js` | Reads `<address>/local-ca.crt` with verification off, then fingerprints and requires a click; the page compares against `deploy/local/trust-root.sh` |
| The same fetch, during the install | `installer/trust-root.ps1.in` (generated with the address baked in) | Reads `<address>/local-ca.crt`, adds it to `LocalMachine\Root`, records the thumbprint |
| The certificate page | `ui/index.html` | Renders what `src/ca.js` returned; it has no address of its own |
| The clinic's name resolves | `deploy/local/README.md` step 1, `deploy/local/start.sh:189` | The hosts entry is part of the installation; the script refuses a loopback name and prints the exact line to add |
| The served origin | `deploy/env.local.example:52` (`CLIENT_URL=https://clinic.local`), `deploy/modes/local.caddy` | The certificate names the address; the API's origin check compares against it |
| The API's loopback refusal | `server/src/config/env.ts:524` | `placeholderOriginProblem` - the reason a name is required at all |
| A default sender address | `server/src/config/env.ts:154` (`EMAIL_FROM`), `deploy/compose.observability.yaml:123` | `no-reply@clinic.local` - a default only, unrelated to the shell |
| Tests that assert the name | `server/tests/architecture/local-edge-mode.test.ts`, `server/tests/deploy/local-installation-id.test.ts`, `server/tests/deploy/backup-keys.test.ts`, `server/tests/architecture/env-guard-*.test.ts`, `server/tests/communication/channels.test.ts` | They run the local scripts against `clinic.local` and a hosts file |
| The build's only proof it packages | `desktop-check` CI job | Runs the address rules, opens a window under Playwright, and packages the app unpacked |
| The record | `desktop/README.md`, `specs/079-hybrid-local-first/prototype-scope.md:73`, `specs/079-hybrid-local-first/work-packages/wp-02/profile-design.md:148` | State the address as a fact |

`CLINIC_ADDRESS` appears in `scripts/embed-address.mjs`, `package.json`'s scripts (not its build config), `tests/`, `README.md` and this file -
and nowhere in the app's run-time code, which reads only what the build step wrote; `clinic.local` appears in the deployment scripts, the env
examples, six server test files and the two spec records above.

## 3. What would break if it changed, and the smallest safe change

Item by item:

- **`scripts/embed-address.mjs`** stops being a guard and becomes a default, or moves its refusal to first run.
- **`src/main.js`'s navigation guard** loses its constant: the allow-list would have to come from a value read at startup, which is a different
  kind of check (it can be wrong at runtime, where a constant cannot).
- **`src/ca.js` and `installer/trust-root.ps1.in`** are the ones that matter: the unverified fetch would target a value the machine can edit. It
  must then verify against a pinned fingerprint *before* showing the certificate, and the human comparison becomes a second gate rather than the
  only one.
- **The hosts entry and `start.sh`** are unaffected - they are about the name resolving, not about who decided it.
- **Six server test files** assert `clinic.local`; they would keep working, because they set the value themselves.
- **`desktop-check`** would need an address to build, as today.

**The smallest safe change, if he ever asks:** keep the name requirement (the API's loopback refusal is not the shell's to remove), and make the
address a **signed configuration value bound to the installation identity at first run** - T029 (signed installation, trusted HTTPS and pairing) and
T031 (installation identity and registration) are exactly that work. The CA fetch then verifies the pinned fingerprint before displaying anything,
and the compiled constant goes. That is a WP-06/WP-04 change with its own tests, not a one-line edit, and it is the direction `README.md`
already names.

## 4. The name itself: `.local`, and why it stays

`clinic.local` is a `.local` name, and RFC 6762 reserves that suffix for multicast DNS. Recorded here because it is a choice and not an
inheritance, and it was asked directly on 2026-12-20 while the gateway was being written:

- **It stays, for now.** On Windows, where this installation lives, the DNS client reads the hosts file before any resolver runs, so the name
  answers `127.0.0.1` even on a machine with an mDNS responder installed - and `deploy/windows/native/native-stack.ps1` fails its gateway step if it
  cannot write that line and read it back, so the failure this suffix could cause is a failed install with the line named, never a wrong address.
- **`.internal` (RFC 8375) is where it moves when the address stops being a build-time constant** - T029/T031, the signed configuration bound to the
  installation identity, described in section 3 as the smallest safe change. That is one rename, with the shell build, the trust record,
  `deploy/env.local.example`, `deploy/modes/local.caddy`, `deploy/local/start.sh` and the six server tests together. Doing it before then would move
  the name twice for a name no clinic ever sees.
