# The clinic's address: where it came from, what depends on it, and what changing it would cost

**The short version, for anyone tempted to treat the address as cosmetic: it is not. The API refuses a loopback origin
(`server/src/config/env.ts:524`), because a passkey's relying party needs a stable name - so a local installation has to serve a name at all. The
shell then compiles that name in, for a separate reason (the one unverified certificate read). A clinic does not need a memorable domain; it does
need a name.**

Written 2026-12-18 at the owner's instruction, after he decided the domain is not important right now ("it was mainly so a clinic's system looks
distinctive") and asked for everything that depends on it to be recorded so nothing old breaks later. **This is a record, not a plan**: nothing here
is scheduled, and no code changed to write it.

## 1. Where the requirement came from

It came from **two different needs that both landed on the same value**, and only one of them is about looking distinctive.

**(a) The API refuses a loopback origin, so a local installation must serve a name.** `server/src/config/env.ts:524` `placeholderOriginProblem`
refuses `localhost`, `*.localhost`, `127.*` and `[::1]` for `CLIENT_URL` (audit C7-27). The reason is in
`specs/079-hybrid-local-first/work-packages/wp-02/profile-design.md:148`: a passkey's relying party needs a stable name, and "one clinic, one
machine" invites exactly the address that is refused. That record says the local installation serves `https://<name>` (for example
`https://clinic.local`), the name resolves on that machine, and the certificate names it - and that delivering that certificate is WP-06 T029-01.

**(b) The shell compiles that name in.** Commit `84058afc` (2026-12-18, "T021: the desktop shell, one window at one address compiled in per
customer") is where `CLINIC_ADDRESS` enters the tree, and its message says "Per-customer builds with the address baked in, **as decided**" - the
decision is #200's. Two reasons are given there and in `src-tauri/src/main.rs`: a window that can be sent to another origin is "a browser with no
address bar", and there is to be no second connection path to the server.

**(c) The reason that still stands is neither of those.** It is `ca.rs`: the shell makes exactly one request with certificate verification off (the
read of the local authority's root, over the connection that root is meant to make trustworthy). Its comment says why the address is compiled:
"certificate verification is off for exactly one request: one path, one address - the one compiled into this build." A configurable address would
let anyone who can write that file point the unverified fetch at their own server and offer their own root, leaving only a human comparing two
SHA-256 strings in the way.

**So: (a) is a real requirement and is about security, not looks; (b) is a design choice made in #200/T021; (c) is the part of (b) that would be
expensive to give up.** If the owner's "the domain is not important" means "a clinic does not need a memorable domain", nothing here changes -
`clinic.local` already is the unremarkable default. If it means "no name at all", then (a) blocks it before the shell is involved.

## 2. Everything that depends on it today

| What | Where | How it depends |
| --- | --- | --- |
| The build refuses without it | `desktop/src-tauri/build.rs` | `CLINIC_ADDRESS` required, normalized by the node script, refused if not `https` with an origin and no path |
| The address rules | `desktop/scripts/address.mjs`, `desktop/tests/address.test.mjs` | The one rule set; the build calls this file rather than re-implementing it |
| The window's origin allow-list | `desktop/src-tauri/src/main.rs:29` | `const ADDRESS: &str = env!("CLINIC_ADDRESS")` - the only origin the window may stay on; everything else goes to the system browser |
| The one unverified fetch | `desktop/src-tauri/src/ca.rs` | Reads `<address>/local-ca.crt` with verification off, then fingerprints and requires a click; the page compares against `deploy/local/trust-root.sh` |
| The certificate page | `desktop/ui/index.html` | Renders what `ca.rs` returned; it has no address of its own |
| The clinic's name resolves | `deploy/local/README.md` step 1, `deploy/local/start.sh:189` | The hosts entry is part of the installation; the script refuses a loopback name and prints the exact line to add |
| The served origin | `deploy/env.local.example:52` (`CLIENT_URL=https://clinic.local`), `deploy/modes/local.caddy` | The certificate names the address; the API's origin check compares against it |
| The API's loopback refusal | `server/src/config/env.ts:524` | `placeholderOriginProblem` - the reason a name is required at all |
| A default sender address | `server/src/config/env.ts:154` (`EMAIL_FROM`), `deploy/compose.observability.yaml:123` | `no-reply@clinic.local` - a default only, unrelated to the shell |
| Tests that assert the name | `server/tests/architecture/local-edge-mode.test.ts`, `server/tests/deploy/local-installation-id.test.ts`, `server/tests/deploy/backup-keys.test.ts`, `server/tests/architecture/env-guard-*.test.ts`, `server/tests/communication/channels.test.ts` | They run the local scripts against `clinic.local` and a hosts file |
| The crate's only proof it compiles | `desktop-check` CI job | Builds the crate; it needs an address to build at all |
| The record | `desktop/README.md`, `specs/079-hybrid-local-first/prototype-scope.md:73`, `specs/079-hybrid-local-first/work-packages/wp-02/profile-design.md:148` | State the address as a fact |

`CLINIC_ADDRESS` appears in exactly three **source** files (`build.rs`, `main.rs`, `README.md`) and nowhere else in the tree - four once this document is committed, which is why the word matters to anyone grepping; `clinic.local` appears in the
deployment scripts, the env examples, six server test files and the two spec records above.

## 3. What would break if it changed, and the smallest safe change

Item by item:

- **`build.rs`** stops being a guard and becomes a default, or moves its refusal to first run.
- **`main.rs`'s navigation guard** loses its constant: the allow-list would have to come from a value read at startup, which is a different kind of
  check (it can be wrong at runtime, where a constant cannot).
- **`ca.rs`** is the one that matters: the unverified fetch would target a value the machine can edit. It must then verify against a pinned
  fingerprint *before* showing the certificate, and the human comparison becomes a second gate rather than the only one.
- **The hosts entry and `start.sh`** are unaffected - they are about the name resolving, not about who decided it.
- **Six server test files** assert `clinic.local`; they would keep working, because they set the value themselves.
- **`desktop-check`** would need an address to build, as today.

**The smallest safe change, if he ever asks:** keep the name requirement (the API's loopback refusal is not the shell's to remove), and make the
address a **signed configuration value bound to the installation identity at first run** - T029 (signed installation, trusted HTTPS and pairing) and
T031 (installation identity and registration) are exactly that work. The CA fetch then verifies the pinned fingerprint before displaying anything,
and the compiled constant goes. That is a WP-06/WP-04 change with its own tests, not a one-line edit, and it is the direction `desktop/README.md`
already names.
