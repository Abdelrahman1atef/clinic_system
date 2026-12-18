# The desktop shell (T021, 079 WP-27)

One window, one address, compiled in at build time. This is a container for the product, not a second product: the shell opens the clinic's own
`https` address, and reception and doctor machines still use a browser against the same server (#200).

**One build per address, not one build per clinic.** A clinic running the product on its own machine serves the same `https://clinic.local`, so one
build serves every one of them; a separate build happens only for a clinic that has its own domain. What is sold per clinic is the **licence**
(the feature set, WP-07/WP-08), not the binary.

**Why the address is compiled in rather than read from a file.** `ca.rs` makes exactly one request with certificate verification off - the read of
the local authority's root, over the connection that root is meant to make trustworthy. If the address came from a configuration file, anyone who
could write that file could point that one unverified request at their own server and offer their own root, leaving only the fingerprint comparison
- a person at a clinic comparing two SHA-256 strings - between them and an installed certificate. A compiled address means replacing a signed binary
instead. That is the whole reason, and it is the reason to keep it until something better exists.

**The planned direction.** T029 (signed installation, trusted HTTPS and pairing) and T031 (installation identity and registration) make the address
a **verified value bound to the installation identity at pairing** rather than a compiled constant. When that lands, the constant goes and the
README paragraph above becomes history - until then, do not harden the constant as though it were permanent.

Where the address requirement came from, everything that depends on it, and what changing it would cost: [`address.md`](address.md).

## What is here

| Path | What it is |
| --- | --- |
| `src-tauri/build.rs` | Bakes `CLINIC_ADDRESS` into the binary at build time, and refuses a build without it or with a non-`https` address |
| `src-tauri/src/main.rs` | The window; navigation away from that address goes to the system browser instead of the shell |
| `src-tauri/src/ca.rs` | The local certificate authority's root: read from the clinic's own server, fingerprinted, installed only from a click, removable |
| `src-tauri/tauri.conf.json` | Bundle config: Windows `nsis` and `msi`, no address in it |
| `scripts/address.mjs` | The address rules, checked before a build is configured, with `tests/address.test.mjs` |
| `ui/index.html` | The certificate page: what a clinic reads when this computer does not trust the clinic's certificate yet |

## Building one for a customer

The address is baked in, so a different **address** is a different build and a different signature - which for self-hosted clinics means the same build, because they all serve `https://clinic.local`. See the note at the top.

The build calls `scripts/address.mjs` to check the address, so the rules are the tested ones - and the value compiled in is the normalized one it
printed, not the string that was typed.

```sh
# on a Windows machine with Rust, the WebView2 runtime and a code-signing certificate
set CLINIC_ADDRESS=https://clinic.local
cargo install tauri-cli --version "^2"
cargo tauri build
```

The build refuses to start without `CLINIC_ADDRESS`, and refuses anything that is not `https` with an origin and no path. Both refusals are
deliberate: a wrong address in a shipped binary is a clinic whose product does not open, and the customer cannot fix it.

## The certificate page (T029-01, step 2)

The clinic's server makes its own certificate (`deploy/modes/local.caddy`), and Windows refuses a certificate it has not been told about. A webview
pointed at that address shows its own error page, which says nothing a clinic can act on, so the shell shows its own page instead:

1. **It reads the root from the clinic's own server** at `<address>/local-ca.crt`, over the connection the certificate is meant to make
   trustworthy. That is the one request in this build that skips verification, it goes to the one address compiled in, and it reads one file.
2. **It shows the fingerprint before anything can be installed, and asks for the comparison.** The SHA-256 on screen is over the same bytes that
   would be installed, and it is the value `deploy/local/trust-root.sh` prints on the server. The page says so next to it, and says to stop if the
   two differ: the display alone is decoration, and the comparison is the control.
3. **It installs only from a click**, through Windows' own consent prompt (`Start-Process -Verb RunAs`), and nothing installs at startup, on a
   schedule, or as part of an upgrade.
4. **It is reversible**: the same page removes the certificate by the same thumbprint, and prints the `certutil -delstore` command for a person who
   would rather do it themselves.

When no certificate can be read at all - the server is not running - the page says so and offers no install: there is nothing to show, so there is
nothing to install.

**The page is Arabic first.** The person who reads it is standing at a clinic machine in Egypt, most likely does not read English, and is looking at
a security warning they did not ask for. Every sentence they need - what is wrong, the comparison, the consent, the undo - is in Arabic, with the
English underneath as a support layer for whoever helps them. The rest of the desktop surface is still English; this page is the one place where
that would have made the screen useless to its reader.

## Two things the shell does on purpose, and one thing nobody has proven

**Denying every new window includes the clinic's own origin**, so a page that opens its own print view or a same-site popup with `target="_blank"`
lands in the system browser rather than in a second webview. That is the trade: one window means one thing to guard, and a print view in a browser
tab is a small annoyance next to a second webview nobody is watching. Revisit it only if a clinic complains, not before.

**Nothing slow runs on the thread that draws the window.** Every command is `async` and hands its blocking part to `spawn_blocking`, because a
non-async Tauri command runs on the main thread: the elevated install waits for Windows' consent prompt, and a page that freezes while it asks for
that consent is a page nobody can read. The window is also created before anything is read from the network, so a machine whose server is down sees
the page that explains it instead of a blank frame while the shell finds out.

**The shell has never been run, only compiled.** `desktop-check` proves the crate compiles and the certificate rules hold; it does not open a window.
A Windows build on a real machine is what proves the window opens at the customer's address and that a link to a lab's portal lands in the system
browser instead of inside the shell. That sentence stays here until someone has done it, and nothing in this repository may describe the shell as
working before then.

## What this sandbox could not do

- **Compile it locally.** There is no Rust toolchain here. The CI `desktop-check` job (ubuntu, WebKitGTK, `cargo check` and `cargo test`) is what
  proves the crate compiles and that the certificate rules hold; a Windows build is what proves the shell opens.
- **Run the certificate flow.** No Windows machine and no certificate store: the elevation prompt, the store check and the install itself have never
  been executed. What CI does run is the part that can be run anywhere - the PEM decode, the two digests, both HTTP framings, and the elevated
  command's argument list.

  The Windows run has four things to prove, and the third is the one that can hide: the window opens at the clinic's address; a link to a lab's
  portal opens in the system browser rather than inside the shell; **with the certificate absent the page says it is not trusted**, because a store
  check that answers "trusted" for a certificate that is not there sends the clinic straight to the webview error this page exists to replace; and
  the install, once accepted, is followed by the app opening on its own.
- **Sign it, or produce the installer.** No Windows machine and no certificate.
