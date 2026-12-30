# Moving the clinic to another computer

A transfer is how the clinic changes hands from one computer to another: a new host, a replacement after a failure, or a move back to a machine
that used to hold it. It is three recorded steps, and the clinic is not the new computer's until all three have happened.

This page says what each step is, what the numbers on the record mean, and what to do when a step refuses. It is written for the person doing
the move, not for the person who wrote the code.

## What the record is

One row per move, in `installation_transfers`, with:

- **who moved the clinic to whom** - `from_installation` and `to_installation`, both installation identifiers;
- **the certificate the new computer holds**, and the thumbprint of the one it replaces;
- **the recovery point** the move starts from, and how old it was;
- **the state** - `requested`, `approved`, `completed` or `abandoned`;
- **who approved it**, when, and why;
- **the two numbers** described below;
- **the owner's commercial terms**, if any were agreed. Empty means none were agreed, which is not the same as "no fee".

A transfer moves through its states in that order and no other. The database refuses a fifth state, and refuses an approval with nobody behind
it.

## The three steps

**1. Record and approve.** A transfer is recorded as `requested`, naming both computers and the certificate the new one holds. It becomes
`approved` only with a person's name and a reason on the row. **Nothing moves until it is approved**, and a machine that promotes itself with
no approved record is refused.

**2. Promote the replacement.** On the new computer, under the approved transfer, the promotion writes three things in one transaction: the
transfer becomes `completed` with the instant the clinic changed hands, the certificate the record names becomes current for this computer, and
the computer's own state row records which certificate it holds. If any of the three cannot be written, none of them is.

**3. Activate.** A restored installation comes up in recovery mode - it serves reads and refuses writes. Activation makes it live, and what it
must show depends on a fact rather than on a flag: the restored data carries `installation_identities`, and if this machine holds the key for
that identity then the data came from here.

- **The data is this machine's** (same-host restore - a failure, a disk, a restore onto the computer the clinic was already on). Nothing moved,
  so no transfer exists and none is cited, and **no downtime is recorded**: there was no outage to measure, and a number would be invented.
- **The data belongs to another installation.** The clinic moved. Activation refuses unless it is given a transfer that is `completed`, describes
  the move the data came from, and does not move the clinic to the computer the data is already from. The downtime is measured from the transfer's
  fence or recorded as unknown under an attestation (below). What this does **not** check is that the transfer's destination is this computer -
  see "How the move path knows which computer it is on" below for why the restored data cannot say, and where that check lives instead.
- **The data carries no identity** - a backup taken before identities existed. Activation refuses with its own sentence rather than falling through
  to either path: nothing in the data says which computer the clinic came from. Restore a backup that carries the identity, or mint one and
  record a transfer.

Activation finds this machine's key file itself, in this order: `--identity-key`, then `IDENTITY_KEY_FILE`, then
`%ProgramData%\Kelancare\keys\identity.key` - where the installer mints the key, with the clinic's data rather than beside the program that an
update replaces - and last `<installation root>\Host\app\keys\identity.key`, the derivation from where the command is installed, which is where
an installation minted before #1138 keeps its key. A machine whose data root is not the default is what the two settings are for.

**Citing a transfer on a same-host restore is ignored, not obeyed.** The path is decided by the data and the disk, once; if the key matches the
data's identity, nothing moved, so a `--transfer` given out of habit or by a script is not used - its record is not written and no downtime is
recorded on it - and the command says so. The alternative, refusing, would break every script that always passes the flag; the alternative that
matters is the one this replaces, where the flag decided and a same-host restore was written as a move.

**A key that is named but cannot be used is not "another computer".** Three states have three answers: no key offered, a key file that does not
exist or cannot be read, and a key that was read and does not match. Only the last means the data belongs to another installation. The middle one
names the path and says nothing about whose data this is, because an operator told "another computer" on the strength of a typo records a
transfer for a move that never happened.

**How the move path knows which computer it is on.** The restored data says which computer the clinic *came from*; it does not say which
computer it is now, because the restore replaced this machine's identity row with the source's. So the move path checks the source: the
transfer's `from_installation` must be the identity in the restored data, or the record describes a different move. The destination is carried
by the transfer row being on this machine and by its promotion having run here - a promotion this machine cannot perform for another computer,
because it signs with this machine's own key. The alternative, restoring this machine's own identity row before activation so the destination
could be compared directly, would mean the restore decided which computer it is running on, and that is the decision this design deliberately
leaves to the key.

**What activation does not verify, and what follows from it.** Activation does not verify that the transfer's recorded destination
(`installation_transfers.to_installation`) is the machine it is running on. **A completed transfer can therefore be accepted on a machine that is
not the recorded destination**, and that machine becomes live as the clinic. The binding that would make the check possible does not exist yet:
`to_installation` is a separate identifier, not a public key and not bound to one (`server/prisma/schema.prisma:5154`), and after a restore the
transfer row and the identity row both come from the archive, so there is nothing local to compare it against. The promotion does compare the
record's destination with the machine performing the promotion (`promotion.ts:114`) - that is where the destination is established - but a
restore performed afterwards on a different machine is not something activation can see. Restore onto the computer you intend: nothing in this
path proves it is the right one.

**Two things this does not prove.** Matching the key proves possession of the identity key, not that this is the same physical machine - a
copied key file is a copy, and a machine that has a copy of the clinic's key will be treated as the clinic's machine. And the transfer path does
not verify the target's identity independently of the restored data: it checks that the transfer describes the move the data came from, and takes
the destination from the transfer row being on this machine with its promotion run here. Both are stated here so that nobody reads the refusal
sentences as stronger evidence than they are.

## The refusals, and what to do about them

| What you see | What it means | What to do |
|---|---|---|
| "the restored data carries no installation identity …" | The backup predates installation identities, so nothing says which computer the clinic came from. | Restore a backup that carries the identity, or mint one and record a transfer. |
| "this machine was not given the key that would prove the data is its own …" | Activation was run without the identity key file, so it cannot tell a restore from a move. | Run it again with `--identity-key` pointing at this machine's key file. |
| "belongs to installation … which is another computer … needs a transfer record" | The data is another installation's and no transfer was cited. | Record and approve a transfer, promote under it, then activate with `--transfer`. |
| "the installation key file … does not exist, so this machine cannot show whether the restored data is its own" | The path is wrong or the key is not on this machine. Nothing here says the data belongs to another computer. | Check the path, or pass the key file this installation was minted with. No transfer is needed until the data actually is another computer's. |
| "the installation key file … could not be read as a key (…)" | The file is there and is not a readable key, or this account cannot read it. | Check the file is this installation's private key and that the account running the command can read it. |
| "… is still requested" | The move was recorded and never approved. | Get it approved, promote, activate again. |
| "… is approved but this computer has not been promoted" | Approval is not promotion. | Run the promotion under that transfer, then activate. |
| "… was abandoned" | The move was called off. The clinic is still where it was. | Record a new transfer if the clinic is to move. |
| "moves the clinic from A, and the data restored on this computer belongs to B, so this transfer does not describe this move" | The transfer is not the move this data came from. | Find the transfer that moved this clinic, or check which backup you restored. |
| "moves the clinic to X, and the data restored on this computer already belongs to X, so this record describes a move back to the computer the clinic is on" | The data is that computer's already: this is a same-host restore with a key that did not prove it. | Restore again and pass that machine's identity key file instead of a transfer. |
| "records no moment at which the old computer was isolated" | Nothing on the record says the old host stopped writing. | If you have isolated it, record the attestation (below) and activate again. If not, isolate it first - completion is not isolation. |

Every refusal is a sentence naming what was found, not an error code, and each one says what restores the situation. A transfer id that does not
exist produces the "belongs to installation … which is another computer … needs a transfer record" sentence rather than one naming the id: the
activation reads the transfer it was given, finds nothing, and reports that no transfer was cited. Quote the sentence when
you call for help; it contains the transfer id and the two identifiers.

## Isolating the old computer, and the attestation

A transfer row that says `completed` records that the clinic changed hands **in the database**. It says nothing about whether the old computer
stopped writing, and the product cannot check. Activation therefore needs evidence of isolation, and there are two kinds:

- **An observed fence** - the promotion records the moment the clinic changed hands, and the downtime is measured from it.
- **An operator's attestation** - you state that you isolated the old machine, and the record keeps your name, when you said it, and what you
  did: `--isolation-attested-by` and `--isolation-attestation` on `recovery-activate`, for example "old host powered off and its disk removed,
  ticket 4417".

An attestation is recorded **as an attestation**, and it is not a fence timestamp. A record activated this way has **no downtime figure**,
because nobody observed the moment the old computer stopped - and a figure inferred from when the record completed would look measured and be
assumed. **The absence is the correct state, not a defect to work around.** If you need the number, the way to get it is to observe the
isolation next time, not to reconstruct it afterwards.

**Who may attest is not settled.** It is an open question (OD-33) and the product does not decide it: the command records whoever runs it as
the attester. Until policy says otherwise, treat the attester as the person accountable for the old machine having been isolated.

A clinic moved **before this change** may have a transfer with no observed isolation and no attestation. Such a record cannot be activated as
it stands - record the attestation if you isolated the machine, and the downtime will be unknown for that move.

## The two numbers

They are recorded separately and are never added together.

- **Downtime** - from the moment the old computer was fenced to the moment the replacement started serving. Written by the activation, and
  **absent when the isolation was attested rather than observed**.
- **Backup age** - how old the recovery point was when the move started. Written when the transfer is recorded.

They answer two different questions. Downtime is how long the clinic could not be used; backup age is how much work it may have lost. A single
"recovery took X" figure merges an outage with a data-loss window, and it is the number someone would quote to the clinic afterwards, so the
record keeps them apart and this page says why.

## What a transfer does not prove

Read this before telling anyone the move is complete.

- **It does not prove the old computer has stopped.** A stopped service is a fact about a machine you can reach; a machine that is switched
  off, unplugged or on another desk answers nothing. The record says the clinic was moved. It does not say the old host is gone, and the
  product cannot check that. **Retiring the old machine is your job, and nothing here does it for you.**
- **It does not stop an old computer writing to its own copy.** A machine that comes back up on its own data, with its own workstations, is a
  second clinic. Its workstations are refused only when they are pointed at a computer that no longer holds the current certificate; a machine
  restored together with its own workstations, with no trusted evidence independent of them, cannot tell that the clinic moved. That is the
  case the operator's procedure covers, and this record cannot.
- **It does not authenticate the operator.** The row records a name it cannot verify. Anyone holding the disk and the key can produce an
  installation that looks authorised. The record makes the hand-over deliberate, dated and attributable; it does not make it authorised.
- **It does not prove the workstations need no rebinding** until that case runs on a real move. The design says a workstation that already
  trusts the host certificate opens the clinic on a replacement that presents the same certificate and answers on the same address - that is a
  claim until a move proves it.

## Before you tell the clinic it is done

1. The transfer is `completed` and the replacement is `live`.
2. The clinic's pages answer on the address the workstations use.
3. A workstation that was joined before the move opens the clinic without editing its trust file.
4. **The old computer is off the network or wiped.** Not stopped - retired. The record cannot say this, so a person has to.
5. The downtime and the backup age are both on the record, and you have read them rather than assumed them.
