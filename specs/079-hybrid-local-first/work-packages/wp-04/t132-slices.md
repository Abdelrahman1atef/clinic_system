# WP-04 | T132 work in slices

T132 (hardware recovery and transfer) is WP-04's other task. It has no task register of its own, so the work is cut into slices here, each one mergeable and each one stating what it does not do.

**The design's slice 4 is not this slice 4.** The design cuts the fourth piece as the trust path - a workstation opens on the replacement with no trust-file edit, and a different fingerprint is refused. That is the pairing side and it is not ours. The two halves are different because they answer different questions: the trust path asks *can this machine reach that host at all*, and this slice asks *may this machine be the clinic*. A workstation can pass the first and must fail the second, and a design that folded them together would let a reachable machine become an authority.

## Slices

1. **The transfer record and the downtime it promises** (`#1103`, on master as `05b0b777`). One row per move, its states, its approval, and the two numbers kept apart: the outage and the backup age.
2. **The promotion** (`#1132`, on master as `0db4ea6f`). The replacement becomes the clinic's authority under an approved transfer, and the fence instant is written by the promotion rather than inferred from completion.
3. **Activation requires evidence** (`#1137`). Which evidence is a fact about the restored data, not a flag: if this machine holds the key for the identity the data carries, it is a same-host restore and no transfer or downtime is recorded; if the data is another installation's, a completed transfer of that move is required; if the data carries no identity, activation refuses with its own sentence. A failure after the commit says the commit happened, because the clinic is live and a command that says otherwise sends an operator to restore again.
4. **A workstation is not the clinic** (this slice). The authority half of the same question.

## Slice 4 - a workstation is not the clinic

A machine that joined a host is not that host, and nothing about it may make it one.

- **It refuses `recovery-arm` and `recovery-activate`**, with a sentence that names it as a workstation and says where the clinic's authority is.
- **It refuses a restore**, rather than producing a second authority from the clinic's backup.
- **A workstation whose host has changed refuses to serve until it is re-joined**, and the case says what it refuses and what it still does: a workstation that goes completely dark on a host change is a clinic that cannot work, which is a different failure from the one this slice prevents.

Two conditions decide whether that is a property or a message.

- **The refusal comes from a fact the workstation cannot change about itself**, not from a flag or a configuration value it holds. The join record is that fact, and the cases must show what happens when someone edits the local configuration to claim it is the host. If editing a file turns a workstation into an authority, the check is decoration.
- **The host-change case proves the boundary and not the outage.** What it refuses and what it still does are both stated in the case, because a machine that stops working on a host change is a second failure dressed as a refusal.

It does not depend on the installation identity: a workstation's question is "am I the host", which the join record answers, not "which machine was this data taken from". That is why slice 4 can move while slice 3 waits on #1138.
