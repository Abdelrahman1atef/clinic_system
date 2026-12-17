# The desktop shell (T021, 079 WP-27)

One window, one address, compiled in per customer. This is a container for the product, not a second product: the shell opens the clinic's own
`https` address, and reception and doctor machines still use a browser against the same server (#200).

## What is here

| Path | What it is |
| --- | --- |
| `src-tauri/build.rs` | Bakes `CLINIC_ADDRESS` into the binary at build time, and refuses a build without it or with a non-`https` address |
| `src-tauri/src/main.rs` | The window; navigation away from that address goes to the system browser instead of the shell |
| `src-tauri/tauri.conf.json` | Bundle config: Windows `nsis` and `msi`, no address in it |
| `scripts/address.mjs` | The address rules, checked before a build is configured, with `tests/address.test.mjs` |
| `ui/index.html` | Never rendered: Tauri's bundler requires a frontend dist to exist, and the window opens the clinic's address instead |

## Building one for a customer

Per-customer builds are the product model: the address is baked in, so a different clinic is a different build and a different signature.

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

## What this sandbox could not do

- **Compile it locally.** There is no Rust toolchain here. The CI `desktop-check` job (ubuntu, WebKitGTK, `cargo check`) is what proves the crate
  compiles, and a Windows build is what proves the shell opens.
- **Sign it, or produce the installer.** No Windows machine and no certificate.
- **Install the local CA.** That is step 2 (T029-01's trusted local certificate) and is deliberately not started.
