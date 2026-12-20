; T021 (079 WP-27): what this installer does beyond copying files, and the order it does it in.
;
; 1. The clinic itself: the database, the API, the worker, the gateway, the name and the certificate - the payload's own entry point,
;    `install-host.ps1`, which is the same file `.github/workflows/windows-setup.yml` runs on a runner with Git and Node taken off it. It runs here
;    because this is the one moment the installer is elevated, and because a second elevation for the same product reads as broken.
; 2. The certificate, again, from `resources\trust-root.ps1`: the host's step 9 already trusts the root it generated, and this is the same script
;    with the same address. It is idempotent, and running it here is what covers an installation whose gateway came up after step 9 gave up on it.
;
; A failure in (1) means there is no clinic: the shell would open onto nothing. NSIS is a poor place to read a failure and report it, but it is the
; only place that can say so while the person is still looking at the setup, so it says it in one box - which step, what that means, and the log to
; send - and then finishes. It does not abort: a clinic with the product and no services can be helped by running the same setup again, and the
; script it runs is idempotent, while an install that stops half way leaves a person with nothing to open and nothing to send.

!include "LogicLib.nsh"
!include "${__FILEDIR__}generated\address.nsh"

!macro customInstall
  DetailPrint "Installing the clinic: the database, the services and the gateway on ${CLINIC_ADDRESS}."
  DetailPrint "This takes a few minutes. Leave the setup running until it says it has finished."
  DetailPrint "Step 1 of 2: the clinic's services..."
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\payload\install-host.ps1" -PayloadRoot "$INSTDIR\resources\payload" -ClinicAddress "${CLINIC_ADDRESS}"'
  Pop $0
  ${If} $0 == 0
    DetailPrint "The clinic is installed and answering on ${CLINIC_ADDRESS}."
  ${Else}
    DetailPrint "The clinic did not start: install-host.ps1 exited $0, which is the step of nine it stopped at."
    ; Silent (the CI lane installs this way) must never block on a box nobody is there to dismiss.
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "Kelan Care is installed, but the clinic itself did not start.$\r$\n$\r$\nThe setup stopped at step $0 of 9. Nothing you did caused it and nothing is lost - the same setup can be run again once the cause is fixed.$\r$\n$\r$\nThere is a log in your temporary folder ($TEMP) named native-stack-*.log. Send it to us and we will tell you what to do next."
    ${EndIf}
  ${EndIf}

  DetailPrint "Step 2 of 2: trusting the clinic's certificate..."
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\trust-root.ps1"'
  Pop $0
  DetailPrint "trust-root.ps1 exited $0 (0 = trusted, 1 = could not read or add, 2 = not a certificate; the app will offer the button)"
!macroend

!macro customUnInstall
  DetailPrint "Removing the certificate this install added, if it added one..."
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\trust-root.ps1" -Remove'
  Pop $0
  DetailPrint "trust-root.ps1 -Remove exited $0 (0 = removed, 3 = no record of one this product added, so nothing was removed)"
!macroend
