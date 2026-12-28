# Proving two devices: one clinic, a host and a workstation

This is a proof to run by hand on two Windows machines. It answers one question the code cannot: **does a second device do real work, and what does it do when the host goes down?**

What it proves, if it passes:

1. A workstation joins a clinic that is installed on another machine, with the address and the pairing code the Owner reads off the host.
2. A person signs in on the workstation and records work - an appointment and a payment - and the host has both.
3. The host is stopped, and the workstation says something a receptionist can act on.
4. The host comes back, and the workstation works again without being reinstalled.

What it does not prove: that the workstation survives the host being gone for an hour with work in progress, that it can take over, or anything about backups. Those are separate and are not claimed here.

## Before you start

- **Two Windows machines on the same network.** One is the host (the clinic), one is the workstation. Neither needs internet after the install, but both need to reach each other.
- **The installer.** From the `windows-installer` workflow's artifacts: `kelancare-setup`, which holds `KelanCare-Setup-<version>.exe`. Artifacts are kept 14 days. The same `.exe` installs both machines; the choice is a page inside it.
- **A user who can sign in on the workstation.** The Owner you create on the host works; a second user is closer to real use, and needs a role that may book and take a payment.
- **The pairing code is single-use and expires in ten minutes.** Mint it when the second machine is ready to install, not before.

## Machine A - the host

1. Run `KelanCare-Setup-<version>.exe`. On the page that asks what this machine is, leave the default: **this computer is the clinic**. Windows will warn that the publisher is unknown; that is expected and accepted.
2. When it finishes, the clinic opens. Create the clinic and the Owner.
3. Note the address in the window's address bar, and use it exactly as it is written there. It is the clinic's own address on your network, normally `https://clinic.local` - **with no port**. A clinic's installation refuses an address that is not served on 443, so there is no `:8443` to add; that form belongs to the stand-in host the automated lanes use, not to a machine the setup installed.
4. **Mint a pairing code.** There is no screen for this yet, so it is two commands in PowerShell on the host. Sign in first, then mint:

```powershell
# the address from the host's window, exactly as written there - normally https://clinic.local
$host_ = 'https://clinic.local'
$login = Invoke-RestMethod -Method Post -Uri "$host_/api/v1/auth/login" -ContentType 'application/json' `
  -Body (@{ email = 'OWNER@EXAMPLE.COM'; password = 'THE-OWNER-PASSWORD' } | ConvertTo-Json)
$token = $login.data.token
$mint = Invoke-RestMethod -Method Post -Uri "$host_/api/v1/pairing-codes" -Headers @{ Authorization = "Bearer $token" }
$mint.data | Format-List code, expires_at
```

The answer carries `code` (eight characters), `expires_at` (ten minutes) and `fingerprint` - the fingerprint of the certificate the host serves, which the workstation will check.

5. Keep the code and the address for the next step. Do not close the host's window.

## Machine B - the workstation

1. Run the same `KelanCare-Setup-<version>.exe`. On the page that asks what this machine is, choose **this computer joins a clinic on another computer**, and type the address and the code from the host.
2. Finish the install. The address is checked on that page, so a wrong address is refused there rather than after the files are copied. A code that is wrong, expired or already used is refused during the install.
3. The app opens on the clinic. **Sign in as the user** - not the Owner if you have a second user.
4. **Book an appointment** for a patient, and **take a payment** against it.
5. Go back to machine A and confirm both are there: the appointment in the day's list, the payment in the money screens. Record what you see.

## Machine A again - take the host down

With the workstation signed in and its window open:

1. On the host, stop the clinic's services in an administrator PowerShell:

```powershell
Stop-Service clinic-api, clinic-gateway, clinic-worker
Get-Service clinic-api, clinic-gateway, clinic-worker | Format-Table Name, Status
```

2. On the workstation, do three things and record each:
   - **Look at the window.** What does it say? (Read the code: the shell loads the clinic's address once and has no retry and no clinic-specific error page, so the expectation is the browser's own "can't reach this page". If it says something better, that is news - record it.)
   - **Try to save something.** Open a form, fill it in, press save. Does it fail loudly, silently, or hang? Does the form keep what was typed?
   - **Reload the window** (Ctrl+R). Same question.
3. Bring the host back:

```powershell
Start-Service clinic-api, clinic-gateway, clinic-worker
```

Wait until the host's own window answers again (reload it if needed), then on the workstation:
   - **Reload the window.** Does the clinic come back without restarting the app?
   - **Restart the app entirely.** Does it come back?
   - **Sign in again if it asks.** Does the session survive the outage?

## What to record

For each numbered step, one line: what you did, what you saw, pass or fail, and the **exact text** of anything that went wrong. Screenshots of the workstation at step 2 of the outage and after the host returns. Times: how long the workstation took to open the clinic after joining, how long it took to notice the host was down, how long to work again after the host came back.

## What counts as a defect

- A workstation that cannot join with a code minted less than ten minutes earlier and an address that is right.
- Work recorded on the workstation that does not appear on the host.
- A workstation that silently loses typed input when the host goes down - silently is the word that matters; a refused save is acceptable, a save that looks successful and is not, is not.
- A workstation that needs a reinstall after the host comes back.
- Anything on the workstation that offers to create a clinic: it must not.

## What is already known, so it is not recorded as a surprise

- The shell loads the clinic's address once at start, with no retry. A host that is down shows the browser's error page, and the person's recovery is to reload or restart the app.
- The workstation holds no copy of the clinic's data: the program, the recorded address and the trusted certificate. It is a window onto the host, not a second copy of it.
- Pairing is refused on a hosted installation by design: a clinic that does not serve itself cannot hand a machine an address to join.
