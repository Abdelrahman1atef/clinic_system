; The page that turns "the setup wrote files" into "a clinic exists": the clinic's name, its country, and the Owner's sign-in.
;
; It is here rather than in the entry point because it is the one thing a person answers, and because the answer has to be given before the setup
; finishes - a clinic with no Owner is a login screen nobody can get past. What it collects goes to `create-owner.ps1` during `customInstall`, which
; runs `bootstrap.js` - the same command `deploy/windows/install-clinic.ps1` has run for the Docker installation since 026, with the same rules: the
; names travel in a file rather than on a command line, and the password is typed twice and never written to a log.
;
; Silent installs never see a page. They take the same values from the environment (KELANCARE_CLINIC_NAME, KELANCARE_CLINIC_NAME_AR,
; KELANCARE_CLINIC_COUNTRY, KELANCARE_OWNER_EMAIL, KELANCARE_OWNER_NAME, KELANCARE_OWNER_PASSWORD), which is what the Windows lane uses to prove the whole path - and a
; silent run with none of them says so in its result file rather than installing a clinic nobody can sign in to.

!include "nsDialogs.nsh"
!include "WinMessages.nsh"
; `EM_SETPASSWORDCHAR`, for the show-password box (#371).
!include "LogicLib.nsh"

; 079 (#153): is this one character in this set? Written here rather than taken from a plugin, because the compiler that builds this installer is not the
; one on a developer's machine: electron-builder downloads NSIS 3.0.4.1, whose StrFunc has no `${Using:}` form at all - so a page written against 3.06.1's
; StrFunc compiled locally and failed the build with `Invalid command: "${Using:StrFunc}"`. A helper of twelve lines has no version to disagree about.
;
; $R7 walks the set, $R8 is its length, $R6 is the character under the cursor; the result is "1" or empty.
!macro IsInSet SET CHAR RESULT
  StrCpy ${RESULT} ""
  StrCpy $R7 0
  StrLen $R8 "${SET}"
  ${Do}
    ${If} $R7 >= $R8
      ${ExitDo}
    ${EndIf}
    StrCpy $R6 "${SET}" 1 $R7
    ${If} $R6 == "${CHAR}"
      StrCpy ${RESULT} "1"
      ${ExitDo}
    ${EndIf}
    IntOp $R7 $R7 + 1
  ${Loop}
!macroend

; Everything below belongs to the pass that installs: electron-builder compiles this script twice, and the uninstaller's pass has neither MUI2 nor the
; page, so anything declared here would be a variable nothing sets or a function nothing calls - `warning 6001` and `warning 6010`, and that compile
; treats a warning as an error.
!ifndef BUILD_UNINSTALLER

; The page's own variables.
Var ClinicPageDialog
Var ClinicNameEnField
Var ClinicNameArField
Var ClinicCountryField
Var ClinicOwnerEmailField
Var ClinicOwnerNameField
Var ClinicPasswordField
Var ClinicPasswordAgainField
Var ClinicShowPassword
Var ClinicNameEn
Var ClinicNameAr
Var ClinicCountry
Var ClinicOwnerEmail
Var ClinicOwnerName
Var ClinicPassword
Var ClinicPasswordAgain
Var ClinicValuesFile
Var ClinicPasswordFile

; The clinic's details are checked in one place, `ValidateClinicAnswers`, and the page is one of its callers rather than the only one: a page that
; states a rule it does not check is worse than no page, because it tells the person the setup has prevented the failure they are about to hit. The
; other caller is `/VALIDATEANSWERS`, which the Windows lane runs against the compiled setup with six sets of answers - the only way to prove the
; refusals without a person clicking them.
;
; `$ClinicError` is empty when the answers are good, and otherwise the sentence the person reads. `$ClinicErrorField` names the box the sentence is
; about, for the lane to assert on rather than on the wording of the sentence.
Var ClinicError
Var ClinicErrorField

Function ValidateClinicAnswers
  StrCpy $ClinicError ""
  StrCpy $ClinicErrorField ""

  ${If} $ClinicNameEn == ""
    StrCpy $ClinicErrorField "the clinic's name"
    StrCpy $ClinicError "The clinic needs a name in English.$\r$\n$\r$\nIt is what the clinic is called on every screen and on every printed invoice."
    Return
  ${EndIf}

  ${If} $ClinicOwnerEmail == ""
    StrCpy $ClinicErrorField "the Owner's e-mail"
    StrCpy $ClinicError "The Owner needs an e-mail address - it is the name they sign in with."
    Return
  ${EndIf}
  ; An e-mail has an @ and a dot. One character at a time, for the same reason as the password below: no plugin, no version to disagree about.
  StrCpy $R0 0
  StrCpy $R1 ""
  StrCpy $R2 ""
  StrLen $R3 $ClinicOwnerEmail
  ${Do}
    ${If} $R0 >= $R3
      ${ExitDo}
    ${EndIf}
    StrCpy $R4 "$ClinicOwnerEmail" 1 $R0
    ${If} $R4 == "@"
      StrCpy $R1 "1"
    ${EndIf}
    ${If} $R4 == "."
      StrCpy $R2 "1"
    ${EndIf}
    IntOp $R0 $R0 + 1
  ${Loop}
  ${If} $R1 == ""
    StrCpy $ClinicErrorField "the Owner's e-mail"
    StrCpy $ClinicError "That e-mail address has no @ in it.$\r$\n$\r$\nIt should look like name@clinic.com."
    Return
  ${EndIf}
  ${If} $R2 == ""
    StrCpy $ClinicErrorField "the Owner's e-mail"
    StrCpy $ClinicError "That e-mail address has no dot in it.$\r$\n$\r$\nIt should look like name@clinic.com."
    Return
  ${EndIf}

  ${If} $ClinicPassword == ""
    StrCpy $ClinicErrorField "the Owner's password"
    StrCpy $ClinicError "The Owner needs a password to sign in with."
    Return
  ${EndIf}
  ${If} $ClinicPassword != $ClinicPasswordAgain
    StrCpy $ClinicErrorField "the Owner's password"
    StrCpy $ClinicError "The two passwords are not the same.$\r$\n$\r$\nType it again in both boxes - a password typed once and mistyped is a clinic nobody can sign in to."
    Return
  ${EndIf}
  StrLen $0 $ClinicPassword
  ${If} $0 < 8
    StrCpy $ClinicErrorField "the Owner's password"
    StrCpy $ClinicError "The password is too short: it needs at least 8 characters."
    Return
  ${EndIf}

  ; The three classes the page's own label promises, and the same three `bootstrap.js` refuses a password for missing (server/src/cli/bootstrap.ts,
  ; spec 6 rule 7). One character at a time: LogicLib has no substring search, and `${StrLoc}` answers "is this character in this set".
  StrCpy $R0 0
  StrCpy $R1 ""
  StrCpy $R2 0
  StrCpy $R3 0
  StrCpy $R4 0
  StrLen $R5 $ClinicPassword
  ${Do}
    ${If} $R0 >= $R5
      ${ExitDo}
    ${EndIf}
    StrCpy $R1 "$ClinicPassword" 1 $R0
    !insertmacro IsInSet "ABCDEFGHIJKLMNOPQRSTUVWXYZ" "$R1" $R9
    ${If} $R9 != ""
      StrCpy $R2 1
    ${EndIf}
    !insertmacro IsInSet "abcdefghijklmnopqrstuvwxyz" "$R1" $R9
    ${If} $R9 != ""
      StrCpy $R3 1
    ${EndIf}
    !insertmacro IsInSet "0123456789" "$R1" $R9
    ${If} $R9 != ""
      StrCpy $R4 1
    ${EndIf}
    IntOp $R0 $R0 + 1
  ${Loop}

  ${If} $R2 == 0
    StrCpy $ClinicErrorField "the Owner's password"
    StrCpy $ClinicError "The password has no capital letter in it.$\r$\n$\r$\nIt needs at least 8 characters, with a capital letter, a small letter and a digit - for example Clinic2026."
    Return
  ${EndIf}
  ${If} $R3 == 0
    StrCpy $ClinicErrorField "the Owner's password"
    StrCpy $ClinicError "The password has no small letter in it.$\r$\n$\r$\nIt needs at least 8 characters, with a capital letter, a small letter and a digit - for example Clinic2026."
    Return
  ${EndIf}
  ${If} $R4 == 0
    StrCpy $ClinicErrorField "the Owner's password"
    StrCpy $ClinicError "The password has no digit in it.$\r$\n$\r$\nIt needs at least 8 characters, with a capital letter, a small letter and a digit - for example Clinic2026."
    Return
  ${EndIf}
FunctionEnd

; The countries the product runs in (`server/src/shared/operating-countries.ts`). The country decides the time zone and the currency, so it is asked
; rather than guessed; Egypt is first because the clinic this build is for is there.
; The wizard's header text lives in a function of its own, and that function is defined by a macro `customPageAfterChangeDir` expands rather than
; written here. electron-builder puts a custom include at the top of the script it generates - before `!include "MUI2.nsh"` - so `MUI_HEADER_TEXT` does
; not exist yet at this point in the compile. A macro expanded later does exist by then, and the function it defines is compiled there.
!macro ClinicHeaderFunction
  Function ClinicPageHeader
    !insertmacro MUI_HEADER_TEXT "The clinic" "Its name, its country, and the sign-in for its Owner."
  FunctionEnd
!macroend


Function ClinicPageCreate
  ; The directory page has run, so `$INSTDIR` is the folder the person chose. This is the first place the page can read it: a macro at the top of
  ; `customPageAfterChangeDir` is expanded at script scope, where NSIS refuses `StrCpy` ("not valid outside Section or Function").
  !insertmacro ResolveClinicPaths
  ; A clinic that already has an Owner is not asked again: the answers would be ignored, and a person who typed them would believe they had changed
  ; the Owner's password. The answer comes from the clinic's own database, through the CLI the previous install left behind - so an installation
  ; whose Owner was never created, or whose Owner has since been deleted, still gets the page and can be put right by running the setup again. With
  ; no installation to ask (a first install, or one whose database is down) the page appears, which is the safe answer.
  Call AskHasOwner
  ${If} $2 == 0
    Abort
  ${EndIf}
  Call ClinicPageHeader
  nsDialogs::Create 1018
  Pop $ClinicPageDialog
  ${If} $ClinicPageDialog == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 26u "The setup is about to install the clinic's database, its services and its certificate on this computer.$\r$\nThese answers are the clinic's name and how its Owner signs in. This page appears once, when the clinic is created; running the setup again does not ask, and does not change the Owner's sign-in. The Owner can change the password later from inside the app."
  Pop $0

  ${NSD_CreateLabel} 0 30u 40% 12u "Clinic name (English)"
  Pop $0
  ${NSD_CreateText} 42% 28u 58% 13u "$ClinicNameEn"
  Pop $ClinicNameEnField

  ${NSD_CreateLabel} 0 42u 40% 12u "Clinic name (Arabic)"
  Pop $0
  ${NSD_CreateText} 42% 40u 58% 13u "$ClinicNameAr"
  Pop $ClinicNameArField

  ${NSD_CreateLabel} 0 54u 40% 12u "Country"
  Pop $0
  ${NSD_CreateDropList} 42% 52u 58% 60u ""
  Pop $ClinicCountryField
  ${NSD_CB_AddString} $ClinicCountryField "Egypt"
  ${NSD_CB_AddString} $ClinicCountryField "Saudi Arabia"
  ${NSD_CB_AddString} $ClinicCountryField "United Arab Emirates"
  ${NSD_CB_AddString} $ClinicCountryField "Kuwait"
  ${NSD_CB_AddString} $ClinicCountryField "Qatar"
  ${NSD_CB_AddString} $ClinicCountryField "Bahrain"
  ${NSD_CB_AddString} $ClinicCountryField "Oman"
  ${NSD_CB_AddString} $ClinicCountryField "Jordan"
  ${If} $ClinicCountry == ""
    StrCpy $ClinicCountry "EG"
  ${EndIf}
  ${If} $ClinicCountry == "SA"
    ${NSD_CB_SelectString} $ClinicCountryField "Saudi Arabia"
  ${ElseIf} $ClinicCountry == "AE"
    ${NSD_CB_SelectString} $ClinicCountryField "United Arab Emirates"
  ${ElseIf} $ClinicCountry == "KW"
    ${NSD_CB_SelectString} $ClinicCountryField "Kuwait"
  ${ElseIf} $ClinicCountry == "QA"
    ${NSD_CB_SelectString} $ClinicCountryField "Qatar"
  ${ElseIf} $ClinicCountry == "BH"
    ${NSD_CB_SelectString} $ClinicCountryField "Bahrain"
  ${ElseIf} $ClinicCountry == "OM"
    ${NSD_CB_SelectString} $ClinicCountryField "Oman"
  ${ElseIf} $ClinicCountry == "JO"
    ${NSD_CB_SelectString} $ClinicCountryField "Jordan"
  ${Else}
    ${NSD_CB_SelectString} $ClinicCountryField "Egypt"
  ${EndIf}

  ${NSD_CreateLabel} 0 66u 40% 12u "Owner's e-mail"
  Pop $0
  ${NSD_CreateText} 42% 64u 58% 13u "$ClinicOwnerEmail"
  Pop $ClinicOwnerEmailField

  ; #450: the Owner's name, and it may be left empty. A clinic that does not want to type it during the setup is not stopped here - the app greets the
  ; person by name once it is set under *Users*, and until then it greets them without one. What is not allowed is a name nobody typed arriving in the
  ; database: that is what the CLI used to do ("Owner" / "Account"), and the Owner's dashboard read it back as *OWNER account*.
  ${NSD_CreateLabel} 0 78u 40% 12u "Your name (optional)"
  Pop $0
  ${NSD_CreateText} 42% 76u 58% 13u "$ClinicOwnerName"
  Pop $ClinicOwnerNameField

  ${NSD_CreateLabel} 0 90u 40% 12u "Owner's password"
  Pop $0
  ${NSD_CreatePassword} 42% 88u 58% 13u "$ClinicPassword"
  Pop $ClinicPasswordField

  ${NSD_CreateLabel} 0 102u 40% 12u "The same password again"
  Pop $0
  ${NSD_CreatePassword} 42% 100u 58% 13u "$ClinicPasswordAgain"
  Pop $ClinicPasswordAgainField

  ; #371: a password field with no way to see what was typed, on the screen that creates the only account on the machine. The Owner asked for it after
  ; mistyping his own address and having no way to check either field. It reveals **both** fields or neither: a toggle that showed one and not the other
  ; would let the two disagree while the person is comparing them, which is the one thing this page must not do.
  ${NSD_CreateCheckbox} 42% 112u 58% 12u "Show the password"
  Pop $ClinicShowPassword
  ${NSD_OnClick} $ClinicShowPassword RevealPassword

  ${NSD_CreateLabel} 0 126u 100% 12u "At least 8 characters, with a capital letter, a small letter and a digit."
  Pop $0

  nsDialogs::Show
FunctionEnd

/**
 * #371: show or hide both password fields together. `EM_SETPASSWORDCHAR` with 0 removes the mask; the mask comes back as the black circle Windows itself uses
 * (0x25CF), so the field looks the way it did before the box was ticked. `InvalidateRect` is what makes the change visible without the person clicking again -
 * the control repaints only when it is asked to.
 */
Function RevealPassword
  ${NSD_GetState} $ClinicShowPassword $0
  ${If} $0 == ${BST_CHECKED}
    SendMessage $ClinicPasswordField ${EM_SETPASSWORDCHAR} 0 0
    SendMessage $ClinicPasswordAgainField ${EM_SETPASSWORDCHAR} 0 0
  ${Else}
    SendMessage $ClinicPasswordField ${EM_SETPASSWORDCHAR} 0x25CF 0
    SendMessage $ClinicPasswordAgainField ${EM_SETPASSWORDCHAR} 0x25CF 0
  ${EndIf}
  System::Call 'user32::InvalidateRect(p $ClinicPasswordField, p 0, i 1)'
  System::Call 'user32::InvalidateRect(p $ClinicPasswordAgainField, p 0, i 1)'
FunctionEnd

Function ClinicPageLeave
  ${NSD_GetText} $ClinicNameEnField $ClinicNameEn
  ${NSD_GetText} $ClinicNameArField $ClinicNameAr
  ${NSD_GetText} $ClinicOwnerEmailField $ClinicOwnerEmail
  ${NSD_GetText} $ClinicOwnerNameField $ClinicOwnerName
  ${NSD_GetText} $ClinicPasswordField $ClinicPassword
  ${NSD_GetText} $ClinicPasswordAgainField $ClinicPasswordAgain
  ${NSD_GetText} $ClinicCountryField $ClinicCountry
  ; The list is in the order above; the code is what the clinic is created with.
  ${If} $ClinicCountry == "Saudi Arabia"
    StrCpy $ClinicCountry "SA"
  ${ElseIf} $ClinicCountry == "United Arab Emirates"
    StrCpy $ClinicCountry "AE"
  ${ElseIf} $ClinicCountry == "Kuwait"
    StrCpy $ClinicCountry "KW"
  ${ElseIf} $ClinicCountry == "Qatar"
    StrCpy $ClinicCountry "QA"
  ${ElseIf} $ClinicCountry == "Bahrain"
    StrCpy $ClinicCountry "BH"
  ${ElseIf} $ClinicCountry == "Oman"
    StrCpy $ClinicCountry "OM"
  ${ElseIf} $ClinicCountry == "Jordan"
    StrCpy $ClinicCountry "JO"
  ${Else}
    StrCpy $ClinicCountry "EG"
  ${EndIf}

  ; Every refusal names the field and says what to do, because the person reading it is standing in a clinic and has one chance to get this right.
  ; The sentences live in `ValidateClinicAnswers`, which is what keeps the page and the lane's checks from drifting apart.
  Call ValidateClinicAnswers
  ${If} $ClinicError != ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "$ClinicError"
    Abort
  ${EndIf}

  ; The values, in a file, for `create-owner.ps1`: a command line crosses the console's code page on its way to the process that writes the clinic's
  ; name, and one mis-decoded byte is a clinic whose Arabic name is unreadable. This installer writes UTF-16, and the script converts it to the UTF-8
  ; the CLI reads. Five lines, one per value, in this order: the script reads them by position. The fifth (the Owner's name) may be empty - the script
  ; leaves it out of what it hands the CLI rather than passing a blank name, and the interface greets a person who has none.
  StrCpy $ClinicValuesFile "$TEMP\kelancare-clinic.txt"
  StrCpy $ClinicPasswordFile "$TEMP\kelancare-owner-password.txt"
  Delete "$ClinicValuesFile"
  Delete "$ClinicPasswordFile"
  ; `FileWrite` on a `w` handle converts to the system code page, so an Arabic clinic name typed on a machine whose ANSI code page is 1252 was stored as
  ; one `?` per character - destroyed here, before PowerShell or Postgres ever saw it, while the rest of the Arabic interface rendered correctly.
  ; `FileWriteUTF16LE` writes UTF-16 and writes **no byte order mark of its own**, and `create-owner.ps1` sniffs for one, so the two bytes go first, by hand.
  FileOpen $0 "$ClinicValuesFile" w
  FileWriteByte $0 0xFF
  FileWriteByte $0 0xFE
  FileWriteUTF16LE $0 "$ClinicNameEn$\r$\n"
  FileWriteUTF16LE $0 "$ClinicNameAr$\r$\n"
  FileWriteUTF16LE $0 "$ClinicCountry$\r$\n"
  FileWriteUTF16LE $0 "$ClinicOwnerEmail$\r$\n"
  FileWriteUTF16LE $0 "$ClinicOwnerName$\r$\n"
  FileClose $0
  FileOpen $0 "$ClinicPasswordFile" w
  FileWriteByte $0 0xFF
  FileWriteByte $0 0xFE
  FileWriteUTF16LE $0 "$ClinicPassword"
  FileClose $0
FunctionEnd

!endif
