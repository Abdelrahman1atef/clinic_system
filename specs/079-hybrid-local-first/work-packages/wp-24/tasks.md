# WP-24 | Local task register

Children of T138-T141. Each has one accountable lead, its own order, tests and evidence requirement. Evidence IDs follow the register's `EV-` convention; none has a run record, and this file does not create one.

## WP-24-T138-01 · A pending sign-up outlives its link

- **Master task:** T138 · **Suite:** LIFE-01 · **Evidence:** `EV-T138-01-LIFE-01`
- **Lead:** signup module
- **Order:** 1 · **Depends on:** T020 (code-complete; the OPS-10 walk is open, recorded as an inherited blocker rather than a prerequisite met)
- **Affected paths:** `server/src/modules/signup/signup.service.ts` (`verify`, `resend`, `cleanupExpired`), `signup.repository.ts`, the `trials-tick` job, `server/src/config/locales/{en,ar}/translation.json`
- **Work:** an expired link no longer ends the sign-up. `verify` answers a distinct state for "expired, resumable" rather than the same field error as "never existed", the daily job stops deleting pending rows at the link's expiry, and the refusal carries what the person needs to get a new link (the existing `resend`, keyed by the e-mail they typed).
- **Tests:** a token past `expires_at` answers the resumable refusal and leaves the pending row intact; `resend` after expiry mints a working link for the same row; a token that never existed still answers the invalid-token refusal, so the two states are distinguishable by the client and by a person
- **Acceptance:** a sign-up interrupted past its window is resumed from the same row, with the clinic name, specialty and phone the person already entered
- **Rollback:** put the deletion back in the daily job and the single refusal back in `verify`; nothing else changes

## WP-24-T138-02 · `sign_in_instead` carries the intent

- **Master task:** T138 · **Suite:** LIFE-01 · **Evidence:** `EV-T138-02-LIFE-01`
- **Lead:** signup module
- **Order:** 2 · **Depends on:** T138-01
- **Affected paths:** `signup.service.ts` (`signup`, `verify`), `auth.service.ts` (what a signed-in owner with no clinic sees), `client/src/pages/` sign-in and sign-up screens
- **Work:** when the e-mail already has an account, the answer names the sign-in route and the pending row survives, so the clinic they were setting up can be offered after sign-in. The pending row is consumable only by its own e-mail, and consuming it goes through the same `provisionTenant` call as `verify` - one provisioning path, not two.
- **Tests:** the pending row survives the `sign_in_instead` answer; a different account cannot consume it; signing in as the right account and accepting provisions exactly one clinic; declining leaves the account with none
- **Acceptance:** a person whose e-mail already has an account either gets the clinic they were setting up, or explicitly does not, and in neither case does the attempt leave a half-provisioned clinic
- **Rollback:** restore the `remove` before the answer; the pending row is deleted as it is today

## WP-24-T138-03 · One clinic per e-mail, as a property

- **Master task:** T138 · **Suite:** LIFE-01 · **Evidence:** `EV-T138-03-LIFE-01`
- **Lead:** verification
- **Order:** 3 · **Depends on:** T138-01, T138-02
- **Affected paths:** `server/tests/signup/` (new or extended), `server/tests/platform/` for the provisioning counts
- **Work:** the property LIFE-01 names, stated once and tested three ways: two verifications of the same token, a verification racing a second sign-up for the same e-mail, and a double submit of the form. Each ends with exactly one organization and one owner for that e-mail.
- **Tests:** the three cases above, each asserting the count of organizations for the e-mail and the count of owners, not only the HTTP status
- **Acceptance:** LIFE-01 passes; a duplicate clinic cannot be produced by any of the three interleavings
- **Rollback:** not applicable (verification); a failure is a defect report

## WP-24-T139-01 · The configuration the form offers is the configuration the server accepts

- **Master task:** T139 · **Suite:** LIFE-01 · **Evidence:** `EV-T139-01-LIFE-01`
- **Lead:** signup and tenant provisioning
- **Order:** 4 · **Depends on:** T138-03, T079-01
- **Affected paths:** `server/src/modules/platform-tenant/platform-tenant.service.ts` (`provisionTenant`), `server/src/modules/signup/`, the sign-up form, `server/src/modules/branch/branch.service.ts` (`branchCreationEligibility`)
- **Work:** the deployment question, the specialty choice and the starter modules the form offers are exactly what provisioning and the resolver accept. Every option is read from the same source the write checks, so a disagreement is a defect in the form rather than a message after submission.
- **Tests:** a specialty the clinic may not hold is not offered and is refused if submitted anyway; a starter module the plan does not carry is not offered; the refusal names plan, specialty or switch, the way WP-12's second-branch refusal does
- **Acceptance:** no form submission reaches a refusal the form could have predicted
- **Rollback:** the form falls back to the specialty list it has today; provisioning is unchanged

## WP-24-T140-01 · The store shows what the catalog defines

- **Master task:** T140 · **Suite:** LIFE-02 · **Evidence:** `EV-T140-01-LIFE-02`
- **Lead:** commercial portal
- **Order:** 5 · **Depends on:** T139-01, T083
- **Affected paths:** `client/src/pages/` (the customer portal), `server/src/modules/plan/`, `server/src/modules/entitlement/` (read only), WP-07's catalog read
- **Work:** owned, eligible, dependent, unavailable and upcoming modules, with prerequisites, version, one-time versus recurring totals, exclusions, renewal and tax before confirmation; a preview of the effective date and the dependency it brings.
- **Tests:** a module whose prerequisite is missing shows the prerequisite rather than a buy button; an expired offer cannot be confirmed; a duplicate purchase across two devices is refused
- **Acceptance:** LIFE-02 passes; nothing the store shows contradicts what the resolver would grant
- **Rollback:** hide the store; the portal's existing screens are unchanged

## WP-24-T142-01 · A second machine is added from inside the clinic

- **Master task:** T142 · **Suite:** LIFE-03 · **Evidence:** `EV-T142-01-LIFE-03`
- **Lead:** installation and pairing
- **Order:** 6 · **Depends on:** T031-02, T139-01
- **Affected paths:** `server/src/modules/device/` (pairing codes, the device list), `client/src/pages/` (a Devices screen beside *What the clinic runs*), `desktop/installer/join-page.nsh` and `join-host.ps1`, `deploy/windows/native/native-stack.ps1` (the host's own address in the pairing answer)
- **Work:** the clinic starts on one machine and grows. The Owner opens **Devices**, sees the machines on the clinic's network, which of them are already joined, and adds one: the server mints a single-use code that lasts ten minutes, and the screen shows it together with the clinic's address and a download link, so the person at the new machine carries both in one step. The new machine still runs the setup once - a Windows machine cannot be added without installing the program - but the installer's join page is pre-filled from that link, and the person types neither the address nor the code. What the new machine ends up with: the clinic's address, the root it trusts (by fingerprint, compared against the certificate actually served), the hosts line that makes the clinic's name resolve on that machine, and **its own user**, never the Owner's.
- **Tests:** a code used twice is refused the second time; a code older than ten minutes is refused; a root that does not match the fingerprint aborts before anything is written; a device removed from the list can no longer open the clinic; the screen shows a joined machine as joined without asking the machine
- **Acceptance:** LIFE-03 passes - a machine that has never seen the clinic installs, joins and signs in with its own user, driven from the clinic's own screen
- **Rollback:** the Devices screen is hidden and the installer's join page falls back to the two fields it has today; the pairing API is unchanged
- **A removed device keeps nothing it can use.** It never held the record; what is on it is the program, the recorded address, the trusted root and the hosts line. On removal the host stops accepting that machine, and the machine itself says plainly that it is no longer part of the clinic and offers two actions - join again with a fresh code, or uninstall. The host does not reach into the removed machine: it cannot know whether that machine still exists, and a removal that depends on the other machine being on would fail exactly when someone is removing a lost laptop.
- **The host does not advertise its name in this task.** Name resolution depends on the customer's network, and a clinic behind a router that blocks broadcast would fail in a way nobody can debug from here. The typed-or-linked address stays, and #1160 remains open as the record that it can go stale; revisit when a real clinic's network is known.
- **Where the device list comes from, and the line between fact and guess.** Certain: the machines that redeemed a code - the host has their row, the name they gave, when they joined and the code that admitted them. Guess: machines on the network that have not joined, which the host can only see if it is asked to scan, and which it must never present as part of the clinic. The screen draws them differently and says which is which; a "devices on your network" list that presents a guess as a fact is the screen that makes an owner think a stranger is connected.

## WP-24-T141-01 · Two sales paths, one fulfilment

- **Master task:** T141 · **Suite:** LIFE-02, LIFE-03 · **Evidence:** `EV-T141-01-LIFE-03`
- **Lead:** fulfilment and support
- **Order:** 6 · **Depends on:** T140-01, T069-01
- **Affected paths:** the store's checkout, `server/src/modules/platform-billing/`, the support-session path, WP-07's fulfilment
- **Work:** unattended purchase and assisted sale both reach T069's idempotent fulfilment. The assisted path records the authorized seller, the customer's acceptance, the payment proof or the grant reason, with separation of duties and an audit entry.
- **Tests:** a store that fails to write leaves no right; a duplicate callback grants once; an assisted sale by an operator without the support session is refused; a refund reverses exactly the line it names
- **Acceptance:** LIFE-03 passes, and no right exists that the fulfilment did not write
- **Rollback:** the assisted path is withdrawn; the unattended path is unchanged

## Ordering and parallelism, in one line

`T138-01 → T138-02 → T138-03 → T139-01 → T140-01 → T141-01`. T138-03 is the property the first two must satisfy, so it comes after both; T140 and T141 each wait on WP-07's catalog and fulfilment rather than on this package's own order.
