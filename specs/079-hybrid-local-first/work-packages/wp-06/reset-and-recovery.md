# Getting back into a clinic that has lost its administrator password

079 (#531). This is the operator-facing account of the recovery path: what the machine holds, what the person does, and what happens when it is all lost.

## What the installation writes

At the end of a successful setup, when the clinic and its Owner have just been created, the setup writes one code:

```
C:\ProgramData\Kelancare\Configuration\recovery-code.txt
```

The file holds the code in plain text and a scrypt hash of that same plain text, with a per-file salt. The plaintext is what the person reads when the
printed summary is gone; the hash is what makes a hand-edited file fail instead of granting a reset. A file whose two halves disagree is refused before
the code is even compared, because that is the one way to make this grant a reset to somebody who never had the code.

The file is readable by **Administrators and SYSTEM only**, with inheritance off. `Configuration` is read by the API and by the recovery service, so a
code that kept the directory's inherited read would be a code every service account on the machine could read.

The code is printed three times at install, and this is deliberate rather than repetitive:

- in the setup's own result file (`kelancare-setup-result.txt`), which is the record a support call asks for;
- on the finish of the setup, in a box, for a person watching it run;
- on the console, for a silent install.

Each of them says the same two things: **write the code down**, and **if the code and the file are both lost, the way back in is a restore from backup**.
That sentence belongs beside the code, not in a footnote: the person reading it is the only one who can prevent the state it warns about.

## What the person does

The Start menu has **KelanCare > Reset the administrator password**. The shortcut asks Windows for administrator rights, because the reset reads an
administrator-only file, writes to the installation's configuration and changes a password in the clinic's database - all three need them, and a run
without them fails halfway through a password change.

The installation folder can be Arabic, and the shortcut has to survive that: on a machine whose system code page is not Arabic, the usual way of writing a
shortcut refuses the path outright - a measured 1252 / `en-US` machine refused a correct 60-character target - so the setup writes it through the wide-string
shell interface instead, and says in its log which of the two writers made the file. The "run as administrator" flag is set in the file's bytes and read
back from the disk either way. If neither writer can do it, the install does not fail and the clinic is not locked out: the setup says so, names
`Host\bin\reset-admin.cmd` as the tool to run by hand, and puts the reason in the operator's message.

It asks for the recovery code (hidden) and the new password twice (hidden). It needs no internet, no vendor, and no support call. It refuses, with the
reason, when:

- the code is wrong - `that is not the recovery code for this installation`;
- the file is not there - `there is no recovery code file at ...: this installation was made without one, and the way back in is a restore from backup`;
- the file has been edited - `the recovery code file has been changed ...`;
- the new password fails the rules the first Owner's password had to pass.

Every attempt is audited, and a refused attempt is audited too: `platform_audit_logs` carries `recovery.admin_reset` with `outcome = refused` and the
reason. A successful reset also writes the clinic's own `audit_logs` row (`owner password reset (offline, from this machine)`), because the password
change goes through the same function the installer's `--set-password` uses.

## The code is spent by being used

A successful reset **rotates the code**: a new one is written to the same file, printed on the console, and its file is restricted to administrators
again - the CLI writes the new file by renaming a temporary over the old one, so the new file carries the directory's ACL until the tool replaces it.

The rotation is the point rather than a nicety. The install summary is printed, photographed and left in a drawer; a code that survived its use is a code
anyone who ever saw that sheet still holds, months later, and nothing would ever show it. The audit row records that the rotation happened.

If the new file cannot be restricted to administrators, the file is **removed**: the code printed a moment earlier is then the only copy, which is a
state a person can act on. A code that is quietly readable by every account on the machine is not.

## When the code is lost

**Restore from backup.** That is the documented fallback and it is the only one: there is no second code, no vendor-held key, and no online path on a
machine with no internet. `deploy/backup/` and the recovery service's rehearsal are the other half of this design - a clinic that never took a backup,
and then lost its code, has no way back in.

Which is why the sentence appears where the code is printed, every time it is printed.
