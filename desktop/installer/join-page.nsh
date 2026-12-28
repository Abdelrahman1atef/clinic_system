; The page that decides what this machine is: the clinic's host, or a workstation joining a clinic that is installed somewhere else.
;
; T029 (079 WP-06), the pairing half. A workstation's setup is built once and installed on many machines, so the address it opens is the host's, and
; the pairing code the Owner reads off the host is the only thing that says which clinic it is joining. The question comes first because the answer
; decides which of the other pages exist at all: a workstation has no clinic to describe, no specialty to pick and no backup disk to name.
;
; A silent install sees no page. It takes the same two answers from KELANCARE_JOIN_ADDRESS and KELANCARE_JOIN_CODE - the code in the environment
; rather than on a command line, and written to a file before it is passed on, for the reason every secret in this product travels in a file.

!include "nsDialogs.nsh"
!include "LogicLib.nsh"

; Everything below belongs to the pass that installs: electron-builder compiles this script twice, and the uninstaller's pass has neither MUI2 nor
; the pages - nor `$ClinicInstalled`, which is declared inside the same guard in `installer.nsh`. A page compiled into that pass reads a variable
; that pass does not declare, and the compile treats that warning as an error. The two neighbour page files are wrapped the same way.
!ifndef BUILD_UNINSTALLER

Var JoinPageDialog
Var JoinHostRadio
Var JoinWorkstationRadio
Var JoinAddressField
Var JoinCodeField

Function JoinPageCreate
  ${If} ${Silent}
    Abort
  ${EndIf}
  ; A computer that already runs a clinic is an upgrade, and an upgrade is not a machine joining another clinic: it keeps the address it was built
  ; and installed for, and it is asked nothing.
  Call DetectExistingInstallation
  ${If} $ClinicInstalled == "1"
    StrCpy $ClinicIsWorkstation ""
    Abort
  ${EndIf}
  nsDialogs::Create 1018
  Pop $JoinPageDialog
  ${If} $JoinPageDialog == error
    Abort
  ${EndIf}
  ${If} $LANGUAGE == ${LANG_ARABIC}
    nsDialogs::SetRTL 1
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 24u "$(JoinIntro)"
  Pop $0
  ${NSD_CreateRadioButton} 0 26u 100% 12u "$(JoinHostOption)"
  Pop $JoinHostRadio
  ${NSD_CreateRadioButton} 0 40u 100% 12u "$(JoinWorkstationOption)"
  Pop $JoinWorkstationRadio
  ${NSD_CreateLabel} 0 58u 40% 12u "$(JoinAddressLabel)"
  Pop $0
  ${NSD_CreateText} 42% 56u 58% 13u "$ClinicJoinAddress"
  Pop $JoinAddressField
  ${NSD_CreateLabel} 0 74u 40% 12u "$(JoinCodeLabel)"
  Pop $0
  ${NSD_CreateText} 42% 72u 58% 13u "$ClinicJoinCode"
  Pop $JoinCodeField
  ${NSD_CreateLabel} 0 90u 100% 22u "$(JoinCodeNote)"
  Pop $0
  ; The host is the default, and it is the default because it is what this setup did before this page existed: a person who does not read the page
  ; gets the machine the product has always installed.
  ${If} $ClinicIsWorkstation == "1"
    ${NSD_Check} $JoinWorkstationRadio
  ${Else}
    ${NSD_Check} $JoinHostRadio
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function JoinPageLeave
  ${NSD_GetState} $JoinWorkstationRadio $0
  ${If} $0 == ${BST_CHECKED}
    ${NSD_GetText} $JoinAddressField $ClinicJoinAddress
    ${NSD_GetText} $JoinCodeField $ClinicJoinCode
    ; The same two rules `join-host.ps1` applies, asked here so a person is told on the page rather than by an install that has already copied the
    ; program and is about to fail at its last step.
    ${If} $ClinicJoinAddress == ""
      MessageBox MB_ICONSTOP|MB_OK "$(JoinAddressMissing)"
      Abort
    ${EndIf}
    ${If} $ClinicJoinCode == ""
      MessageBox MB_ICONSTOP|MB_OK "$(JoinCodeMissing)"
      Abort
    ${EndIf}
    StrCpy $ClinicIsWorkstation "1"
  ${Else}
    StrCpy $ClinicIsWorkstation ""
  ${EndIf}
FunctionEnd

!endif
