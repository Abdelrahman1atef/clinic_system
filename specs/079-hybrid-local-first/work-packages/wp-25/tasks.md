# WP-25 | Local task register

Children of T142-T144. Each has one accountable lead, its own order, tests and evidence requirement. Evidence IDs follow the register's `EV-` convention; none has a run record, and this file does not create one.

T142 was first filed under `wp-24/tasks.md` as `WP-24-T142-01`, which was a filing error: the master plan's package table puts T142 in WP-25 (*Customer activation, services and exit*, `master-plan-r3.md:3270`), and T142 depends on T141 (`:2627`). It also took `Order: 6`, which WP-24's T141-01 already holds, and sat before T141-01 in a package that does not own it. It is here now, first in its own package, and WP-24's ordering line no longer mentions it.

## WP-25-T142-01 · A second machine is added from inside the clinic

- **Master task:** T142 · **Suite:** LIFE-04 · **Evidence:** `EV-T142-01-LIFE-04`
- **Lead:** installation and pairing
- **Order:** 1 · **Depends on:** T031-02, T139-01
- **Affected paths:** `server/src/modules/device/` (pairing codes, the device list), `client/src/pages/` (a Devices screen beside *What the clinic runs*), `desktop/installer/join-page.nsh` and `join-host.ps1`, `deploy/windows/native/native-stack.ps1` (the host's own address in the pairing answer)
- **Work:** the clinic starts on one machine and grows. The Owner opens **Devices**, sees the machines on the clinic's network, which of them are already joined, and adds one: the server mints a single-use code that lasts ten minutes, and the screen shows it together with the clinic's address and a download link, so the person at the new machine carries both in one step. The new machine still runs the setup once - a Windows machine cannot be added without installing the program - but the installer's join page is pre-filled from that link, and the person types neither the address nor the code. What the new machine ends up with: the clinic's address, the root it trusts (by fingerprint, compared against the certificate actually served), the hosts line that makes the clinic's name resolve on that machine, and **its own user**, never the Owner's.
- **Tests:** a code used twice is refused the second time; a code older than ten minutes is refused; a root that does not match the fingerprint aborts before anything is written; a device removed from the list can no longer open the clinic; the screen shows a joined machine as joined without asking the machine
- **Acceptance:** LIFE-03 passes - a machine that has never seen the clinic installs, joins and signs in with its own user, driven from the clinic's own screen
- **Rollback:** the Devices screen is hidden and the installer's join page falls back to the two fields it has today; the pairing API is unchanged
- **A removed device keeps nothing it can use.** It never held the record; what is on it is the program, the recorded address, the trusted root and the hosts line. On removal the host stops accepting that machine, and the machine itself says plainly that it is no longer part of the clinic and offers two actions - join again with a fresh code, or uninstall. The host does not reach into the removed machine: it cannot know whether that machine still exists, and a removal that depends on the other machine being on would fail exactly when someone is removing a lost laptop.
- **The host does not advertise its name in this task.** Name resolution depends on the customer's network, and a clinic behind a router that blocks broadcast would fail in a way nobody can debug from here. The typed-or-linked address stays, and #1160 remains open as the record that it can go stale; revisit when a real clinic's network is known.
- **Where the device list comes from, and the line between fact and guess.** Certain: the machines that redeemed a code - the host has their row, the name they gave, when they joined and the code that admitted them. Guess: machines on the network that have not joined, which the host can only see if it is asked to scan, and which it must never present as part of the clinic. The screen draws them differently and says which is which; a "devices on your network" list that presents a guess as a fact is the screen that makes an owner think a stranger is connected.

## Ordering and parallelism, in one line

`T142-01 → T143 → T144`. T142 waits on WP-24's T141-01 (`master-plan-r3.md:2627`), on T035 and on T029's pairing half, so it starts after that package's last task rather than inside it.
