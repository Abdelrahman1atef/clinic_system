; T021 (079 WP-27): the one thing this installer does beyond copying files - it trusts the clinic's own root while it is already elevated.
;
; The alternative is a prompt at first run, and that is a second elevation for the same product: the host side needs one anyway, and asking twice
; for one install reads as broken. So the root goes in here, and the app only reads it back.
;
; NSIS is a poor place to read a failure and report it, so this does not try. The script's exit code goes to the details log, the install carries
; on either way, and the app's own page is what tells a clinic the certificate is missing and offers the button. A failed trust step must never
; fail an install: a clinic with the product and no certificate can be helped, a clinic with no product cannot.

!macro customInstall
  DetailPrint "Trusting the clinic's certificate..."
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
