# WP-04 | T132 work in slices

T132 (hardware recovery and transfer) is WP-04's other task. It has no task register of its own, so the work is cut into slices here, each one stating what it does not do and each one merging when its own blockers clear rather than when it is written.

**Only slices 1 and 2 are on master.** Slice 3 is implemented and approved (#1137) and cannot merge until the installer identity work in #1138 lands; slice 4 is proposed and not built. Each slice below says which it is. Corrected on 30 December 2026 after the review of #1139: the first version described the transfer record as carrying both numbers and slice 4 as if it worked.

## Where the slice numbering comes from

Nothing in this repository numbers T132's work into slices. `git log -S'slice 4' -- specs docs` returns this file's own commit and nothing before it, and neither the T132 row in `master-plan-r3.md` (`:2488`) nor the T132 constraints in `progress-register.md` cuts the task into pieces. The numbering is this file's own, and it means nothing outside it.

What the repository does record is a split between two halves of the same question, agreed on 29 December 2026 and written in `progress-register.md` under "T132: the constraints the plan's own text puts on it" (`:241`): **ours is fingerprint refusal and workstation re-pairing, because the pairing path is ours (#1028); theirs is fresh certificate issuance, the transfer record and the approved epoch.** The trust path is described in code rather than in a numbered design: `server/src/shared/installation-transfer/installation-transfer.ts:4-5` says a workstation only talks to the machine that holds the clinic's current host certificate, and `promotion.ts:36` says that refusal belongs to the pairing path. Its start-up check does not exist yet (#1105).

**The trust path is a different piece of work, and this document does not number it.** The two halves are different because they answer different questions: the trust path asks *can this machine reach that host at all*, and this slice asks *may this machine be the clinic*. A workstation can pass the first and must fail the second, and a design that folded them together would let a reachable machine become an authority.

## Slices

1. **The transfer record and the downtime it promises** (`#1103`, on master as `05b0b777`). One row per move, its states, its approval, and one of the two numbers: `backup_age_seconds`, how old the recovery point was when the move started. **The second number is not on master.** `fence_closed_at` and `downtime_seconds` are added by slice 3's migration `20261229190000_installation_transfer_downtime` in #1137, which is unmerged, so a transfer recorded on master carries a backup age and no outage at all.
2. **The promotion** (`#1132`, on master as `0db4ea6f`). The replacement becomes the clinic's authority under an approved transfer: one transaction marks the record `completed` with `completed_at` and the thumbprint of the machine it demoted, makes the certificate the record names current and retires the one before it, and writes that thumbprint into the replacement's own state row. The fence instant the outage is measured from is not here either; it arrives with slice 3.
3. **Activation requires evidence** (`#1137`, implemented and approved, not on master, waiting on #1138 before it can merge). Which evidence is a fact about the restored data, not a flag: if this machine holds the key for the identity the data carries, it is a same-host restore and no transfer or downtime is recorded; if the data is another installation's, a completed transfer of that move is required; if the data carries no identity, activation refuses with its own sentence. A failure after the commit says the commit happened, because the clinic is live and a command that says otherwise sends an operator to restore again.
4. **A workstation is not the clinic** (proposed in this file, not implemented). The authority half of the same question.

## Slice 4 - a workstation is not the clinic

**Proposed behaviour, not implemented.** None of the refusals below exists on master. What exists is a database-role check: `recovery-arm` and `recovery-activate` call `ownerOnlyRefusal` (`server/src/shared/installation-state/installation-state.rules.ts:102`), which refuses the application roles (`clinic_app`, `clinic_bypass`) and tells the operator to connect as the owner. That is about which connection the command runs on, not about whether this machine is a workstation: run as the owner, neither command asks the question. There is no join record the server reads - the join writes `%ProgramData%\KelanCare\clinic-address.json` as `{ address, fingerprint, joined_at }` (`desktop/installer/join-lib.ps1:59`), and `desktop/src/address.js` reads only the address - and nothing in the restore path asks whether this machine is a workstation.

The slice proposes that a machine that joined a host is not that host, and that nothing about it may make it one:

- **It refuses `recovery-arm` and `recovery-activate`**, with a sentence that names it as a workstation and says where the clinic's authority is.
- **It refuses a restore**, rather than producing a second authority from the clinic's backup.
- **A workstation whose host has changed refuses to serve until it is re-joined**, and the case says what it refuses and what it still does: a workstation that goes completely dark on a host change is a clinic that cannot work, which is a different failure from the one this slice prevents.

Two conditions decide whether that is a property or a message.

- **The refusal comes from a fact the workstation cannot change about itself**, not from a flag or a configuration value it holds. The join record is that fact, and the cases must show what happens when someone edits the local configuration to claim it is the host. If editing a file turns a workstation into an authority, the check is decoration.
- **The host-change case proves the boundary and not the outage.** What it refuses and what it still does are both stated in the case, because a machine that stops working on a host change is a second failure dressed as a refusal.

It does not depend on the installation identity: a workstation's question is "am I the host", which the join record answers, not "which machine was this data taken from". That is why slice 4 can be specified while slice 3 waits on #1138.
