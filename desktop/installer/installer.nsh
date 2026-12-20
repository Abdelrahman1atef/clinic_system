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
;
; The exit code is the language, and it has three kinds of answer rather than one: 1-9 are the nine steps, 10 is the payload failing its own
; pre-flight check (a file missing from inside the setup, which is a fault in the download and never in the machine), and anything that is not a
; number is `nsExec` failing to start PowerShell at all - which the box must not render as "step error of 9".

!include "LogicLib.nsh"
; `${__FILEDIR__}` is the directory WITHOUT a trailing separator, so the separator is written here. A case resolves this line to a file rather than
; comparing the string, which is how the first version of it - `${__FILEDIR__}generated` - shipped: it built `installergenerated\address.nsh` and the
; manifest case happily asserted the broken spelling.
!include "${__FILEDIR__}\generated\address.nsh"

!macro customInstall
  DetailPrint "Installing the clinic: the database, the services and the gateway on ${CLINIC_ADDRESS}."
  DetailPrint "This takes a few minutes. Leave the setup running until it says it has finished."
  DetailPrint "Step 1 of 2: the clinic's services..."
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\payload\install-host.ps1" -PayloadRoot "$INSTDIR\resources\payload" -ClinicAddress "${CLINIC_ADDRESS}"'
  Pop $0
  ; Kept, because the certificate step below pops into $0 again and the payload is removed on the strength of this answer.
  StrCpy $1 $0
  ${If} $0 == 0
    DetailPrint "The clinic is installed and answering on ${CLINIC_ADDRESS}."
  ${ElseIf} $0 == 10
    DetailPrint "The setup is incomplete: install-host.ps1 exited 10, its own check of the files it carries."
    ; Silent (the CI lane installs this way) must never block on a box nobody is there to dismiss.
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "Kelan Care is installed, but the clinic could not be started.$\r$\n$\r$\nThe setup found that a file it carries is missing or incomplete, before it changed anything on this machine. That is a fault in the file you downloaded, not in your computer.$\r$\n$\r$\nDownload the setup again, and if it says the same thing send us this message - there is a log in your temporary folder ($TEMP) named native-stack-*.log."
    ${EndIf}
  ${ElseIf} $0 == "error"
    DetailPrint "The installation could not be started at all: nsExec could not run PowerShell."
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "Kelan Care is installed, but the clinic could not be started.$\r$\n$\r$\nThe setup could not run the program that installs it - Windows did not let it start. Nothing on this machine was changed.$\r$\n$\r$\nRestart the computer and run the setup again. If it says the same thing, send us this message."
    ${EndIf}
  ${Else}
    DetailPrint "The clinic did not start: install-host.ps1 exited $0, which is the step of nine it stopped at."
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "Kelan Care is installed, but the clinic itself did not start.$\r$\n$\r$\nThe setup stopped at step $0 of 9. Nothing you did caused it and nothing is lost - the same setup can be run again once the cause is fixed.$\r$\n$\r$\nThere is a log in your temporary folder ($TEMP) named native-stack-*.log. Send it to us and we will tell you what to do next."
    ${EndIf}
  ${EndIf}

  DetailPrint "Step 2 of 2: trusting the clinic's certificate..."
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\trust-root.ps1"'
  Pop $0
  DetailPrint "trust-root.ps1 exited $0 (0 = trusted, 1 = could not read or add, 2 = not a certificate; the app will offer the button)"

  ; Under `/S` none of the lines above is visible: `DetailPrint` is suppressed in silent mode and `nsExec`'s log goes to a detail view nobody sees. So
  ; the answer is also written to a file on the machine - the one the Windows lane reads when an install leaves no clinic, and the one a clinic's
  ; support will ask for after a setup that did not work. It names the two exit codes, the address and the payload path, so the next question is
  ; answerable without the machine.
  FileOpen $2 "$TEMP\kelancare-setup-result.txt" w
  FileWrite $2 "Kelan Care setup$\r$\n"
  FileWrite $2 "clinic: ${CLINIC_ADDRESS}$\r$\n"
  FileWrite $2 "payload: $INSTDIR\resources\payload$\r$\n"
  FileWrite $2 "install-host.ps1 exit: $1$\r$\n"
  FileWrite $2 "trust-root.ps1 exit: $0$\r$\n"
  FileClose $2
  DetailPrint "The result of this setup is in $TEMP\kelancare-setup-result.txt"

  ; The payload has done its job once the clinic is installed: the program and its runtime are in `C:\Program Files\Kelancare\Host\app` and
  ; `Host\node`, the app is in `Host\web` and the gateway's configuration in `Host\gateway`. A gigabyte left beside them is a gigabyte the clinic
  ; never asked to keep, and on a laptop it is the first thing anyone notices.
  ${If} $1 == 0
    RMDir /r "$INSTDIR\resources\payload"
    DetailPrint "The files the setup carried have been removed; the clinic runs from its own installation."
  ${EndIf}
!macroend

!macro customUnInstall
  DetailPrint "Removing the certificate this install added, if it added one..."
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\trust-root.ps1" -Remove'
  Pop $0
  DetailPrint "trust-root.ps1 -Remove exited $0 (0 = removed, 3 = no record of one this product added, so nothing was removed)"
!macroend
