# The desktop shell (T021, 079 WP-27)

One window, one address, compiled in at build time. This is a container for the product, not a second product: the shell opens the clinic's own
`https` address, and reception and doctor machines still use a browser against the same server (#200).

**One build per address, not one build per clinic.** A clinic running the product on its own machine serves the same `https://clinic.local`, so one
build serves every one of them; a separate build happens only for a clinic that has its own domain. What is sold per clinic is the **licence**
(the feature set, WP-07/WP-08), not the binary.

## Why Electron, and what it costs

The shell was a Tauri app, which renders with Windows' WebView2. It is not any more, by the owner's decision of 2026-12-19: WebView2's evergreen
bootstrapper downloads the runtime, so a clinic machine that is offline, or locked down enough to block the download, may not be able to install
the product at all. A clinic machine's state is not something this product gets to assume.

Electron carries its own Chromium, so the window opens on any Windows machine whatever it has installed and whether or not it has ever been
online. The price is honest and worth naming: the installer is around 150 MB instead of a few, the Chromium inside is the one shipped with this
build rather than the one Windows keeps updated, and a Chromium security update reaches a clinic only when a new build is installed. That is the
trade the owner chose, and it is the right one for a machine that may never see the internet.

The rules below did not change with the toolkit. They were never about Tauri: they are about one window, one address, and a certificate that is
shown before it is trusted.

## Why the address is compiled in rather than read from a file

`src/ca.js` makes exactly one request with certificate verification off - the read of the local authority's root, over the connection that root is
meant to make trustworthy. If the address came from a configuration file, anyone who could write that file could point that one unverified request
at their own server and offer their own root, leaving only the fingerprint comparison - a person at a clinic comparing two SHA-256 strings -
between them and an installed certificate. So the address is written into the packaged app by the build (`scripts/embed-address.mjs`), where
changing it means rebuilding and re-signing rather than editing a settings file. That is the whole reason, and it is the reason to keep it until
something better exists.

**The planned direction.** T029 (signed installation, trusted HTTPS and pairing) and T031 (installation identity and registration) make the address
a **verified value bound to the installation identity at pairing** rather than a compiled constant. When that lands, the constant goes and the
README paragraph above becomes history - until then, do not harden the constant as though it were permanent.

Where the address requirement came from, everything that depends on it, and what changing it would cost: [`address.md`](address.md).

## What is here

| Path | What it is |
| --- | --- |
| `scripts/embed-address.mjs` | The build step: runs the address rules and writes `src/generated/address.json` and the installer's script, refusing a build without `CLINIC_ADDRESS` |
| `scripts/address.mjs` | The address rules, with `tests/address.test.mjs`; the build step calls this file rather than re-implementing them |
| `src/address.js` | The address this build opens, read from what the build step wrote - and a refusal to start if this build has none |
| `src/main.js` | The window, the navigation rule, and the four commands the page can run |
| `src/navigation.js` | The same-origin comparison and the hand-to-browser decision, as pure functions with tests |
| `src/ca.js` | The local certificate authority's root: read from the clinic's own server, fingerprinted, installed only from a click, removable |
| `src/preload.js` | The only bridge to the page: four named commands and nothing else |
| `installer/installer.nsh` | The NSIS step that trusts the root during the install, while the installer is already elevated |
| `installer/trust-root.ps1.in` | That step's script, with the address filled in by the build |
| `ui/index.html` | The certificate page: what a clinic reads when this computer does not trust the clinic's certificate yet |

## What runs on the clinic's machine

Four Windows services, which is what the setup starts and what an uninstall stops before it removes anything:

| Service | What it is |
| --- | --- |
| `clinic-api` | The clinic's API on port 5000: sign-in, patients, appointments, invoices - everything the app asks for |
| `clinic-worker` | The background work: the queue, the reminders and the jobs that run on a timer. No routes, so it answers its own `/health` on 5001 |
| `kelancare-postgres` | PostgreSQL 16 on port 5433, holding the clinic's data |
| `clinic-gateway` | **Caddy**, the small web server the clinic's name points at |

**Caddy is the clinic's front door.** It answers on the name the build compiled in (`https://clinic.local`), holds the certificate that name is served
with, and passes each request either to the API or to the built app's files. It is here rather than a hand-written server because it is the same server
the hosted deployment runs, because it issues and renews its own certificate without the internet, and because it is the one process on the machine
that listens on port 443 - the API itself is never exposed on a port a browser could reach directly.

An uninstall stops and removes those four services, removes the installation (including the database's binaries and the Node runtime), removes the
line this installation added to the hosts file, and **keeps the clinic's data** in `C:\ProgramData\Kelancare`: the patients, the visits, the invoices
and the uploaded documents. Installing again on the same machine finds them where they were, which is why keeping is not a question in this version -
deleting a clinic's data on the way out needs its own deliberate answer, and that is #367.

## Building one for a customer

The address is baked in, so a different **address** is a different build and a different signature - which for self-hosted clinics means the same
build, because they all serve `https://clinic.local`. See the note at the top.

The build calls `scripts/address.mjs`, so the rules are the tested ones - and the value compiled in is the normalized one it printed, not the
string that was typed.

```sh
# on a Windows machine with node and a code-signing certificate
set CLINIC_ADDRESS=https://clinic.local
npm ci
npm run dist
```

The build refuses to start without `CLINIC_ADDRESS`, and refuses anything that is not `https` with an origin and no path. Both refusals are
deliberate: a wrong address in a shipped binary is a clinic whose product does not open, and the customer cannot fix it.

`npm run dist` produces the NSIS installer (`perMachine`, so it asks for elevation once). The host side of the product is a **separate
installer** and runs first - two installers rather than one chaining the other, because a chain is a place where a failure cannot be read or
reported.

## The certificate, during the install

The clinic's server makes its own certificate (`deploy/modes/local.caddy`), and Windows refuses a certificate it has not been told about. The root
is added to the machine's store **during the install**, while the installer is already elevated (`installer/installer.nsh`), so a clinic answers
one Windows prompt for the whole product instead of a second one at first run.

1. **The installer's script reads the root from the clinic's own server** at `<address>/local-ca.crt`, over the connection the certificate is
   meant to make trustworthy, retrying for about half a minute because the host side has just been installed and its server may still be
   starting. That is the one unverified request in the product, and it is a trust-on-first-use decision.
2. **It refuses anything that is not a certificate** before touching the store, adds it to `LocalMachine\Root`, and reads it back out of the
   store before recording anything.
3. **It writes a record** - `%ProgramData%\KelanCare\trusted-root.json`, with the thumbprint - which is the only thing that says this product put
   that certificate there.
4. **It never fails the install.** If the server is not up, the script exits non-zero, NSIS prints the code and carries on, and the app's page is
   what tells the clinic and offers the button. A clinic with the product and no certificate can be helped; a clinic with no product cannot.

The app then **reads the store back** and says what it found. The record is a claim and never the answer: a record that names a certificate the
store does not hold is reported as untrusted, and the page says so.

**Uninstalling removes only what this install added.** The uninstaller runs the same script with `-Remove`, which removes the certificate the
record names. With no record it removes nothing and says so - even when the store holds a certificate for the clinic's address, because a machine
whose root was installed by hand, or by an earlier product, is not this uninstaller's to change.

## The certificate page (T029-01, step 2)

The window always opens on this page, and the page asks the first question itself, so a machine whose server is not up sees a window rather than
nothing.

1. **It reads the root from the clinic's own server** and shows its fingerprint. When nothing can be read - the server is not running - the page
   says so and offers no install: there is nothing to show, so there is nothing to install.
2. **It shows the fingerprint before anything can be installed, and asks for the comparison.** The SHA-256 on screen is over the same bytes that
   would be installed, and it is the value `deploy/local/trust-root.sh` prints on the server. The page says so next to it, and says to stop if the
   two differ: the display alone is decoration, and the comparison is the control.
3. **The button installs only from a click**, through Windows' own consent prompt (`Start-Process -Verb RunAs`). It is the fallback for a machine
   where the installer's step could not run; nothing installs at startup, on a schedule, or as part of an upgrade.
4. **It is reversible**: the same page removes the certificate by the same thumbprint, and prints the `certutil -delstore` command for a person who
   would rather do it themselves.

**The page is Arabic first.** The person who reads it is standing at a clinic machine in Egypt, most likely does not read English, and is looking at
a security warning they did not ask for. Every sentence they need - what is wrong, the comparison, the consent, the undo - is in Arabic, with the
English underneath as a support layer for whoever helps them. The rest of the desktop surface is still English; this page is the one place where
that would have made the screen useless to its reader.

## Two things the shell does on purpose

**Denying every new window includes the clinic's own origin**, so a page that opens its own print view or a same-site popup with `target="_blank"`
lands in the system browser rather than in a second window. That is the trade: one window means one thing to guard, and a print view in a browser
tab is a small annoyance next to a second window nobody is watching. Revisit it only if a clinic complains, not before.

**Nothing slow runs on the thread that draws the window.** Every command is `async`, and the certificate work - a process start that waits for
Windows' consent prompt, a network read, a certificate store listing - happens off the UI thread. The window is created before anything is read
from the network, so a machine whose server is down sees the page that explains it instead of a blank frame while the shell finds out.

## What is proven, and what is not

**A window opens, on Linux.** `tests/window.spec.mjs` launches the real app with Playwright and reads the page: there is one window, its URL is the
certificate page, the address on it is the one compiled in, a `target="_blank"` link that is not the clinic's address gets no window of its own, an
in-page navigation that is not the clinic's address does not move the window, a link that is not the clinic's reaches the system opener as the
exact address - character for character - and against a real self-signed HTTPS server the fingerprint on screen is the SHA-256 of the certificate
served. The opener is replaced by a recorder in that test, which is also what makes it runnable here: a real hand-off spawns a child process that
holds the worker's pipe open until the teardown budget runs out. That is the assertion the Tauri shell never had - it was compiled in CI and never once ran, so a call that
does not exist and a page that renders nothing both shipped green.

**The installer ships it, and the window opens on Windows.** `windows/window-proof.ps1` runs in the `Windows native` job and does what a clinic's
machine does, in order, printing each step:

1. **the clinic's server, for real**: Caddy 2.11.9 - the version `deploy/web.Dockerfile` pins, downloaded and checked against the digest the
   release publishes - with `local_certs` and the `/local-ca.crt` handler `deploy/Caddyfile` serves. Its leaf is issued by Caddy's own
   intermediate, so the chain Windows has to build is a real one; the proof used to serve a self-signed openssl file as both leaf and root, which
   meant no chain was ever built. `skip_install_trust` is set, because otherwise Caddy installs its own root into the machine's store and step 4
   could never fail;
2. `clinic.test` in the hosts file, the entry `deploy/local/start.sh` prints for a real clinic;
3. `npm run dist` with the address compiled in, producing the NSIS installer a clinic would receive;
4. **before the install**, that build unpacked says `untrusted` - the store holds no root yet - and shows the fingerprint of the certificate it
   read, which is the state a clinic sees first and the answer Linux cannot give (its store is unreadable, so it says `unknown`). The same fact is
   then established at the layer the window uses: a TLS client that validates against this machine's store must **refuse** Caddy's leaf, and the
   refusal must be the chain - a recording callback has to report `RemoteCertificateChainErrors`, because a protocol or cipher mismatch throws the
   same exception and would otherwise be read as the right answer;
5. the installer run silently, which is where `customInstall` fires and `trust-root.ps1` reads the root, adds it to `LocalMachine\Root` and
   writes its record;
6. `certutil -store Root` lists the thumbprint of the certificate that was served - computed from the file, not read from the record - and the
   record names the same one and says the installer wrote it. A validating client must now **accept** the same leaf, and the chain it builds - leaf,
   Caddy's intermediate, root from the store - must end at that exact thumbprint;
7. **the installed app**, from `C:\Program Files`, opened by Playwright: it reads the store, finds the root trusted, and opens the clinic's address
   by itself, landing on the page Caddy serves. The same run proves the hand-off: an outside link's address reaches the operating system's opener
   as the exact address - scheme, host, port, path and query, compared character for character - and a link inside the clinic's own origin stays in
   the window. The opener is replaced with a recorder for that, and what that leaves unproven is stated below;
8. **the rotation**: Caddy stopped, its data directory removed and started again - what a rebuilt clinic server does - with the new root required
   to be a different thumbprint; then the installer over a machine that trusts the replaced root: the store holds the new one and no longer holds
   the old one, the record names the new one, and a validating client chains to it;
9. the uninstaller run silently, after which the root and the record are both gone - the first root already gone by the rotation, which the log
   says out loud so a reader does not have to wonder whether it was missed;
10. Caddy stopped and the installer run again: `trust-root.ps1` retries, gives up and exits non-zero, the install carries on, nothing is
   trusted or recorded, and the app says the server is not answering instead of pretending - the state a clinic hits when the host install finished
   before its server was up.
11. **the consent prompt, and why this machine cannot show it**: the proof prints its own token and UAC state - elevated, `EnableLUA`,
   `ConsentPromptBehaviorAdmin`, `PromptOnSecureDesktop`, session - and asserts the two facts its conclusion rests on: the process is elevated,
   and the administrator consent prompt is switched off, so nothing was answered on the way in. If a future image runs the job unelevated or turns
   the prompt back on, this step fails and the conclusion gets read again instead of quietly staying true. What would establish the prompt is a
   machine with UAC at its default where a non-elevated user starts the installer: the dialog appears, approving it completes the install and the
   trust step, and cancelling it leaves nothing installed, nothing in the store and no record;

**The first run of it failed at step 1, twice over** - not in the installer or the store, but in how Windows PowerShell reads a program.
`openssl` writes its progress to stderr, and with `$ErrorActionPreference = 'Stop'` PowerShell 5.1 turns a native program's stderr into a
terminating error: the script died with `NativeCommandError` and no `FAILED` line of its own, which is the worst shape a failure can take here.
Every program now runs through one helper that relaxes the preference for exactly its own scope, reads stderr as text and takes the exit code as
the verdict. The same script also ran `npx playwright test windows/untrusted.spec.mjs` with no `--config`, which reads `desktop/tests`, finds no
such file and exits non-zero - a step that reports a failure it never measured. Both are rules in `tests/manifest.test.mjs` now, because neither
is visible from reading the script on a machine that is not Windows.

**The next two runs were read one round each, and both failures were in this script rather than in the installer.** The first looked for an
uninstall entry by its exact name: `electron-builder` writes the product name *and the version* (`Kelan Care 0.1.0`), so an exact match could never
have found it - and the step could say nothing else about what the installer had done. The second found the entry and then read the install root
from its `InstallLocation`, which that key does not carry. So the entry is now waited for (up to two minutes: an NSIS stub can hand the work to an
elevated copy of itself and return before that copy is done), found by the prefix of the name, and its directory read from `UninstallString` - the
uninstaller inside the root - with `DisplayIcon` as the fallback, up to the first `.exe` so a quoted path with spaces is read whole. Which value
answered is printed. The directory is then proved by the executable at it, because a registry value is a claim about a directory and the file is the
fact; a miss prints every key the run added with those values, the Program Files directories it did and did not create, and the installer's own
output.

The proof writes its own log to `%TEMP%\window-proof-<stamp>.log` and the job's failure step posts its tail to the pull request, redacted the way
the recovery lane does it, headed by the branch head from the event payload's `pull_request.head.sha` rather than the `pull/<n>/merge` commit the runner checks out (there
is no `GITHUB_HEAD_SHA`; the reference has `GITHUB_HEAD_REF`). The first
two rounds of this proof were read through a job log that needs a token.

**Step 6 found the defect, and it was in the trust step's fetch.** The install exits 0, registers itself, installs to `C:\Program Files\Kelan Care`,
and `LocalMachine\Root` did not hold the served thumbprint. On a miss the proof now runs the *installed* `resources\trust-root.ps1` - the same file,
same compiled address - and prints what it says, which turned a silent empty store into a sentence: `attempt 1 of 10 could not read
https://clinic.test:8443/local-ca.crt: The underlying connection was closed: An unexpected error occurred on a send`, ten times. The server was
answering - the app read the same URL in step 4 - so the fault was the fetch: `ServerCertificateValidationCallback` was a scriptblock, and Windows
PowerShell 5.1 runs the TLS callback on a thread with no runspace, so the callback threw inside the handshake. It is a compiled static method now
(`Add-Type`, then the delegate built from it), which needs no runspace, and `tests/ca-route.test.mjs` keeps the scriptblock form out.

**And the fetch read the wrong thing once it worked.** With the callback fixed the request succeeded, and the script then refused its own response:
`what the server answered is not a DER certificate`. `Invoke-WebRequest` hands back `Content` as text for some content types and as a byte array for
others - the fixture that then stood in for the clinic's server labelled it `application/x-pem-file` - and a byte array cast to a string is `45 45 45 ...`, which strips to something that
base64-decodes into garbage and starts `E3`, not the `30` a DER sequence starts with. `RawContent` turned out to be a string in that PowerShell, so casting it to
bytes failed instead. The body now comes from one helper that accepts either shape from either property - `Content` and `RawContent`, text or bytes -
and lets the certificate decide: the first candidate that carries a PEM block is the body. The proof reads the same certificate under three
labels - Caddy's own answer for a `.crt`, then `application/octet-stream` and `text/plain` from two handlers that set the header - with the
helper extracted from the shipped script, and it asserts the label each request comes back with as well as the certificate it parsed. That second
assertion is not decoration: without it the probe passes when every request answers the same label, which is what happens the moment the handlers
that set the labels are removed. Caddy's own answer is the platform's, too - Go's mime table gives `application/pkix-cert` on Linux and
`application/x-x509-ca-cert` on Windows, which the first Windows run of this probe found - and the probe accepts both for that request while
requiring the exact label for the two it sets itself. Both rejection messages carry evidence - the decoded length and its first bytes, the body's length and its first characters - so a
future surprise is a sentence in the log rather than another run.

The compiled method was not enough on its own: `[ClinicTrust]::Accept` evaluates to a `PSMethod`, and 5.1 will not convert that to
`RemoteCertificateValidationCallback` when it assigns the property - it converts scriptblocks and existing delegates, not method references. The
delegate is built explicitly (`[System.Delegate]::CreateDelegate(...)`) and assigned. Two facts, not one, and the proof now checks both in its first
second - compile the type, build the delegate, assign it, clear it - instead of discovering the second one six minutes later as a store timeout.
`desktop/tests/trust-callback.test.mjs` does the same where a PowerShell is on PATH and says so where there is none.

Two things that came out of reading that failure are rules now: a program's output goes through `Say` and not the console, because the first re-run
arrived with an exit code and no message - the message had gone to the job log and not to the file the pull request gets; and the re-run's result is
never the install's verdict. It notes whether a record existed before it, removes any record it wrote itself (the record's `by` is the app's own
closed set, `installer` or `app`, so the proof may not invent a third value), and the step fails with the install's own fact either way.

**Rotation is handled, and now proved.** A rebuilt Caddy data volume mints a new authority, so the root a machine trusts is not permanent. The
installer reads this product's record first: if it names a thumbprint the served root does not match, that thumbprint is removed from
`LocalMachine\Root` and only then is the new root added and recorded - "only what this install added" now means "this product's root, whichever
one that is today". The removal is keyed on the record and nothing else: a root somebody installed by hand is not this install's to remove, and if
the record is missing, cannot be read, or names a thumbprint the store no longer holds, nothing is removed - the new root is added and recorded, and
whatever the record named stays where it is. Step 8 of the proof
asserts the machine is trusting the first root and the record names it *before* it rotates, so "the old one is gone" cannot pass on a machine that
never had it; it then rebuilds the authority, installs again, and asserts the store holds the new root, does not hold the old one, the record names
the new one, and a validating client chains to it. Step 9 asserts the same two facts going in - the second root is trusted and the record names it -
and then that the uninstall removed that one and the record, with the first root already gone by the rotation.

**Still not proven:**

- **Windows' consent prompt.** A GitHub-hosted Windows machine runs the job as an administrator with UAC set to elevate without asking - GitHub
  documents the first, and the image's own `Configure-BaseImage.ps1` sets `ConsentPromptBehaviorAdmin` to 0 - so `customInstall` runs `certutil`
  without a prompt and the dialog a clinic sees is never shown. Step 11 prints that machine's values and asserts the premise, so a runner that
  stops being elevated or starts prompting turns the proof red rather than leaving this paragraph quietly wrong. The prompt is Windows' second
  gate and nothing here has seen it; what would is a machine with UAC at its default and a non-elevated user starting the installer;
- **signing**, SmartScreen and Defender reputation, and how long an install takes on a clinic's hardware;
- **that Windows then launches a browser.** The hand-off is proved on Linux and on the Windows job up to the boundary the app owns: the exact address reaches
  `shell.openExternal`, from a page served over https by the clinic's own Caddy, in the installed app - and a same-origin link does not. The opener
  itself is replaced with a recorder, because a runner has no browser to hand the address to, so the step after the boundary is stubbed and not
  observed. If a clinic ever reports that a link in the app does nothing, the first place to look is whether `shell.openExternal` reached the
  operating system: this proof stops there by design, and there is where the app's guarantee ends;
- what Chromium does with a `target="_blank"` on a clinic's own machine, and what a real clinic's Caddy volume contains that the proof's own Caddy
  run does not - the proof runs the same Caddy version and the same configuration, not the container the clinic will have;
- **the address repair, end to end.** `installer/repair-address.ps1` - the workstation whose clinic moved - is held by cases in
  `test-join-host.ps1` on the Windows lane, and the shell's half is held on Linux. What no job has done is the sequence a clinic sees: a record
  pointing at an address nothing answers at, the clinic's name answering somewhere else, Windows' consent prompt, and a page that says the address
  changed. The lane proves the decision and the write on a fixture; the prompt and the reopen are the parts still unwatched.
- **who notices a rotation, and when.** The product now handles one - step 8 rebuilds Caddy's authority and asserts the replaced root is removed
  from the store - but nothing watches for it: there is no monitoring and no alert, the store is read once when the window starts, and the only
  thing that reports a mismatch is the page in front of whoever opened the app. On a clinic that opens it every morning that is the same morning;
  on a machine nobody touches for a week, it is a week.

Until someone has run those, nothing in this repository may describe the shell as working on a clinic's machine.

**Merging is not WP-27 done.** The completion criterion is that the installer ships it and a Windows job has opened the window, trusted the root and
read the store back. The job above is that criterion, step for step - what it does not cover is the list directly above it, and those are the
prompt, the signature and the browser.
