; Test fixture only. The production installer uses installer/installer.nsh and never includes this file.
; The fixture exercises the same generated certificate-trust script at the same elevated installer hooks.
; It does not install a clinic host, create a clinic, or handle backups.
!macro customInstall
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\trust-root.ps1"'
  Pop $0
  DetailPrint "Certificate trust step exited $0"
!macroend

!macro customUnInstall
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\trust-root.ps1" -Remove'
  Pop $0
  DetailPrint "Certificate removal step exited $0"
!macroend
