; The pages that decide what this machine is: the clinic's host, or a workstation joining a clinic that is installed somewhere else.
;
; T029 (079 WP-06), the pairing half. A workstation's setup is built once and installed on many machines, so the address it opens is the host's, and
; the pairing code the Owner reads off the host is the only thing that says which clinic it is joining. The question comes first because the answer
; decides which of the other pages exist at all: a workstation has no clinic to describe, no specialty to pick and no backup disk to name.
;
; **Two pages, and the second one exists only for a workstation.** The owner met the one-page version on 1 January 2027: it drew the address box and
; the pairing-code box in both modes, with the code's explanation under them whatever was chosen, and it read neither box in host mode - so a person
; holding the clinic could type an address and a code that the install would then ignore without saying so. Hiding the boxes instead would have kept
; them in the wizard and in the tab order, and a hidden field with a value in it is the same silent drop with fewer pixels. So the machine that holds
; the clinic is asked one question and shown one sentence - its address, which is the one the build carries - and the two fields live on a page that
; a host never reaches (`JoinDetailsPageCreate` aborts before it draws anything). The shape is the wizard's own: every step is a page that answers
; one question, and a page that has nothing to ask is a page that does not appear.
;
; A silent install sees no page. It takes the same two answers from KELANCARE_JOIN_ADDRESS and KELANCARE_JOIN_CODE - the code in the environment
; rather than on a command line, and written to a file before it is passed on, for the reason every secret in this product travels in a file - and
; `installer.nsh` refuses a run that gives one of them and not the other, because the alternative is a machine that asked to join a clinic and was
; silently installed as one.

!include "nsDialogs.nsh"
!include "LogicLib.nsh"

; Everything below belongs to the pass that installs: electron-builder compiles this script twice, and the uninstaller's pass has neither MUI2 nor
; the pages - nor `$ClinicInstalled`, which is declared inside the same guard in `installer.nsh`. A page compiled into that pass reads a variable
; that pass does not declare, and the compile treats that warning as an error. The two neighbour page files are wrapped the same way.
!ifndef BUILD_UNINSTALLER

Var JoinPageDialog
Var JoinHostRadio
Var JoinWorkstationRadio
Var JoinPageNote
Var JoinDetailsDialog
Var JoinAddressField
Var JoinCodeField
; What `JoinAddressProblem` found, empty when the address is one this machine can join at. A variable rather than a register: the check is a
; function the page calls, and the register it would otherwise use is the one the caller is walking its string with.
Var JoinAddressProblem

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
  ; What the answer means, in one sentence that follows the radio buttons. It is a label rather than two labels shown and hidden: the page says
  ; one thing at a time, and the sentence for the answer that is not chosen is not a second question on the screen.
  ${NSD_CreateLabel} 0 58u 100% 34u ""
  Pop $JoinPageNote
  ${NSD_OnClick} $JoinHostRadio JoinPageNoteUpdate
  ${NSD_OnClick} $JoinWorkstationRadio JoinPageNoteUpdate
  ; The host is the default, and it is the default because it is what this setup did before this page existed: a person who does not read the page
  ; gets the machine the product has always installed.
  ${If} $ClinicIsWorkstation == "1"
    ${NSD_Check} $JoinWorkstationRadio
  ${Else}
    ${NSD_Check} $JoinHostRadio
  ${EndIf}
  Call JoinPageNoteUpdate
  nsDialogs::Show
FunctionEnd

; The sentence under the two answers. The host's own address is in it, because the address is not a question on this machine: it is the one the
; build carries, and a person deciding between "hold the clinic" and "join a clinic" is better served by seeing it than by being told later.
Function JoinPageNoteUpdate
  ${NSD_GetState} $JoinWorkstationRadio $0
  ${If} $0 == ${BST_CHECKED}
    ${NSD_SetText} $JoinPageNote "$(JoinWorkstationNote)"
  ${Else}
    ${NSD_SetText} $JoinPageNote "$(JoinHostNote) ${CLINIC_ADDRESS}"
  ${EndIf}
FunctionEnd

Function JoinPageLeave
  ${NSD_GetState} $JoinWorkstationRadio $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $ClinicIsWorkstation "1"
  ${Else}
    StrCpy $ClinicIsWorkstation ""
    ; A host has no address and no code to be told, and a person who chose "joins" and came back here has left two values behind them. They are
    ; cleared rather than carried: a value that survives the page that asked for it is a value some later step can read without anyone knowing
    ; where it came from, and this product has already installed a machine from an answer nobody gave once.
    StrCpy $ClinicJoinAddress ""
    StrCpy $ClinicJoinCode ""
  ${EndIf}
FunctionEnd

; The workstation's own page: the two things a joining machine cannot work out for itself.
Function JoinDetailsPageCreate
  ${If} ${Silent}
    Abort
  ${EndIf}
  ; The whole point of the split. A machine that holds the clinic is never shown this page, so its address box and its pairing-code box are not on
  ; its screen, not in its tab order, and not there to be filled in and dropped. `JoinPageLeave` is what sets this value, and it sets it to "1" only
  ; when the workstation answer was the chosen one.
  ${If} $ClinicIsWorkstation != "1"
    Abort
  ${EndIf}
  nsDialogs::Create 1018
  Pop $JoinDetailsDialog
  ${If} $JoinDetailsDialog == error
    Abort
  ${EndIf}
  ${If} $LANGUAGE == ${LANG_ARABIC}
    nsDialogs::SetRTL 1
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 24u "$(JoinDetailsIntro)"
  Pop $0
  ${NSD_CreateLabel} 0 30u 40% 12u "$(JoinAddressLabel)"
  Pop $0
  ; The clinic's name is the address this build serves, and a Windows 10 or 11 machine resolves it with nothing installed, so the box starts filled in and
  ; a person on a working network types nothing. It stays editable: a network that blocks multicast needs the host's own address instead, and that is the
  ; fallback this page exists to keep reachable.
  ${If} $ClinicJoinAddress == ""
    StrCpy $ClinicJoinAddress "${CLINIC_ADDRESS}"
  ${EndIf}
  ${NSD_CreateText} 42% 28u 58% 13u "$ClinicJoinAddress"
  Pop $JoinAddressField
  ${NSD_CreateLabel} 0 46u 40% 12u "$(JoinCodeLabel)"
  Pop $0
  ${NSD_CreateText} 42% 44u 58% 13u "$ClinicJoinCode"
  Pop $JoinCodeField
  ${NSD_CreateLabel} 0 62u 100% 24u "$(JoinCodeNote)"
  Pop $0
  nsDialogs::Show
FunctionEnd

Function JoinDetailsPageLeave
  ${NSD_GetText} $JoinAddressField $ClinicJoinAddress
  ${NSD_GetText} $JoinCodeField $ClinicJoinCode
  ; The same rules `join-host.ps1` applies, asked here so a person is told on the page rather than by an install that has already copied the
  ; program and is about to fail at its last step.
  ${If} $ClinicJoinAddress == ""
    MessageBox MB_ICONSTOP|MB_OK "$(JoinAddressMissing)"
    Abort
  ${EndIf}
  ${If} $ClinicJoinCode == ""
    MessageBox MB_ICONSTOP|MB_OK "$(JoinCodeMissing)"
    Abort
  ${EndIf}
  Call JoinAddressProblem
  ${If} $JoinAddressProblem != ""
    MessageBox MB_ICONSTOP|MB_OK "$(JoinAddressBadShape)"
    Abort
  ${EndIf}
FunctionEnd

; Whether the typed address is one this machine can join at - `Test-JoinAddress` in `join-lib.ps1`, in the installer's own words, because a page
; that accepts an address the join will refuse is a setup that fails after it has copied the program.
;
; The rules, and why each one is here rather than only at the other end:
;
;   - `https://`, because the API's guards refuse a non-https client address and the certificate exists so a local installation can satisfy them.
;     Compared the way `-match` compares: PowerShell's operator is case-insensitive, so `HTTPS://clinic.local` is an address it accepts;
;   - a trailing slash is not a difference: `Test-JoinAddress` trims it before it looks, and this trims it before it stores, so the value that
;     reaches the join and the record is the one both of them agree on;
;   - nothing after the host. `/` is a path, `@` is a name and password, and `?`, `#` and `&` are a query or a fragment - all of which
;     `address-rules.js` refuses when the shell reads the record, so an address carrying one is a workstation that installs and then opens nothing;
;   - a host, so the two characters after the scheme are not the whole of the address.
;
; Sets `$JoinAddressProblem` to "" when the address is one this machine can join at, and normalizes `$ClinicJoinAddress` as it goes.
Function JoinAddressProblem
  StrCpy $JoinAddressProblem ""
  ${If} $ClinicJoinAddress == ""
    StrCpy $JoinAddressProblem "missing"
    Return
  ${EndIf}
  StrCpy $R2 $ClinicJoinAddress 1 -1
  ${If} $R2 == "/"
    StrCpy $ClinicJoinAddress $ClinicJoinAddress -1
  ${EndIf}
  StrCpy $R2 $ClinicJoinAddress 8
  ; `${If}` compares strings with `StrCmp`, which is case-insensitive - the way PowerShell's `-match` reads `^https://`. So `HTTPS://clinic.local` is
  ; an address the join accepts, and this page must not be the one that refuses it.
  ${If} $R2 != "https://"
    StrCpy $JoinAddressProblem "not-https"
    Return
  ${EndIf}
  StrCpy $R2 $ClinicJoinAddress "" 8
  StrLen $R3 $R2
  ${If} $R3 == 0
    StrCpy $JoinAddressProblem "no-host"
    Return
  ${EndIf}
  StrCpy $R0 0
  ${Do}
    ${If} $R0 >= $R3
      ${ExitDo}
    ${EndIf}
    StrCpy $R1 $R2 1 $R0
    !insertmacro IsInSet " /@?#&" "$R1" $R4
    ${If} $R4 != ""
      StrCpy $JoinAddressProblem "has-path-or-credentials"
      Return
    ${EndIf}
    IntOp $R0 $R0 + 1
  ${Loop}
FunctionEnd

!endif
