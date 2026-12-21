; The page that turns "the setup wrote files" into "a clinic exists": the clinic's name, its country, and the Owner's sign-in.
;
; It is here rather than in the entry point because it is the one thing a person answers, and because the answer has to be given before the setup
; finishes - a clinic with no Owner is a login screen nobody can get past. What it collects goes to `create-owner.ps1` during `customInstall`, which
; runs `bootstrap.js` - the same command `deploy/windows/install-clinic.ps1` has run for the Docker installation since 026, with the same rules: the
; names travel in a file rather than on a command line, and the password is typed twice and never written to a log.
;
; Silent installs never see a page. They take the same values from the environment (KELANCARE_CLINIC_NAME, KELANCARE_CLINIC_NAME_AR,
; KELANCARE_CLINIC_COUNTRY, KELANCARE_OWNER_EMAIL, KELANCARE_OWNER_PASSWORD), which is what the Windows lane uses to prove the whole path - and a
; silent run with none of them says so in its result file rather than installing a clinic nobody can sign in to.

!include "nsDialogs.nsh"
!include "LogicLib.nsh"
; `${StrLoc}` finds a character in a string: LogicLib has no substring operator, and an e-mail address is checked for its two.
!include "StrFunc.nsh"
${Using:StrFunc} StrLoc

Var ClinicPageDialog
Var ClinicNameEnField
Var ClinicNameArField
Var ClinicCountryField
Var ClinicOwnerEmailField
Var ClinicPasswordField
Var ClinicPasswordAgainField
Var ClinicNameEn
Var ClinicNameAr
Var ClinicCountry
Var ClinicOwnerEmail
Var ClinicPassword
Var ClinicPasswordAgain
Var ClinicValuesFile
Var ClinicPasswordFile

; The countries the product runs in (`server/src/shared/operating-countries.ts`). The country decides the time zone and the currency, so it is asked
; rather than guessed; Egypt is first because the clinic this build is for is there.
Function ClinicPageCreate
  !insertmacro MUI_HEADER_TEXT "The clinic" "Its name, its country, and the sign-in for its Owner."
  nsDialogs::Create 1018
  Pop $ClinicPageDialog
  ${If} $ClinicPageDialog == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 26u "The setup is about to install the clinic's database, its services and its certificate on this computer.$\r$\nThese answers are the clinic's name and how its Owner signs in. The Owner can change the password later from inside the app."
  Pop $0

  ${NSD_CreateLabel} 0 34u 40% 12u "Clinic name (English)"
  Pop $0
  ${NSD_CreateText} 42% 32u 58% 13u "$ClinicNameEn"
  Pop $ClinicNameEnField

  ${NSD_CreateLabel} 0 52u 40% 12u "Clinic name (Arabic)"
  Pop $0
  ${NSD_CreateText} 42% 50u 58% 13u "$ClinicNameAr"
  Pop $ClinicNameArField

  ${NSD_CreateLabel} 0 70u 40% 12u "Country"
  Pop $0
  ${NSD_CreateDropList} 42% 68u 58% 60u ""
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

  ${NSD_CreateLabel} 0 88u 40% 12u "Owner's e-mail"
  Pop $0
  ${NSD_CreateText} 42% 86u 58% 13u "$ClinicOwnerEmail"
  Pop $ClinicOwnerEmailField

  ${NSD_CreateLabel} 0 106u 40% 12u "Owner's password"
  Pop $0
  ${NSD_CreatePassword} 42% 104u 58% 13u "$ClinicPassword"
  Pop $ClinicPasswordField

  ${NSD_CreateLabel} 0 124u 40% 12u "The same password again"
  Pop $0
  ${NSD_CreatePassword} 42% 122u 58% 13u "$ClinicPasswordAgain"
  Pop $ClinicPasswordAgainField

  ${NSD_CreateLabel} 0 144u 100% 26u "The password needs at least 8 characters, with a capital letter, a small letter and a digit. It is not sent anywhere, and it is not written to any log."
  Pop $0

  nsDialogs::Show
FunctionEnd

Function ClinicPageLeave
  ${NSD_GetText} $ClinicNameEnField $ClinicNameEn
  ${NSD_GetText} $ClinicNameArField $ClinicNameAr
  ${NSD_GetText} $ClinicOwnerEmailField $ClinicOwnerEmail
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
  ${If} $ClinicNameEn == ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "The clinic needs a name in English.$\r$\n$\r$\nIt is what the clinic is called on every screen and on every printed invoice."
    Abort
  ${EndIf}
  ${If} $ClinicOwnerEmail == ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "The Owner needs an e-mail address - it is the name they sign in with."
    Abort
  ${EndIf}
  ${StrLoc} $0 "$ClinicOwnerEmail" "@" ">"
  ${If} $0 == ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "That e-mail address has no @ in it.$\r$\n$\r$\nIt should look like name@clinic.com."
    Abort
  ${EndIf}
  ${StrLoc} $0 "$ClinicOwnerEmail" "." ">"
  ${If} $0 == ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "That e-mail address has no dot after the @.$\r$\n$\r$\nIt should look like name@clinic.com."
    Abort
  ${EndIf}
  ${If} $ClinicPassword == ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "The Owner needs a password to sign in with."
    Abort
  ${EndIf}
  ${If} $ClinicPassword != $ClinicPasswordAgain
    MessageBox MB_ICONEXCLAMATION|MB_OK "The two passwords are not the same.$\r$\n$\r$\nType it again in both boxes - a password typed once and mistyped is a clinic nobody can sign in to."
    Abort
  ${EndIf}
  StrLen $0 $ClinicPassword
  ${If} $0 < 8
    MessageBox MB_ICONEXCLAMATION|MB_OK "The password is too short: it needs at least 8 characters."
    Abort
  ${EndIf}

  ; The values, in a file, for `create-owner.ps1`: a command line crosses the console's code page on its way to the process that writes the clinic's
  ; name, and one mis-decoded byte is a clinic whose Arabic name is unreadable. This installer writes UTF-16, and the script converts it to the UTF-8
  ; the CLI reads. Four lines, one per value, in this order: the script reads them by position.
  StrCpy $ClinicValuesFile "$TEMP\kelancare-clinic.txt"
  StrCpy $ClinicPasswordFile "$TEMP\kelancare-owner-password.txt"
  Delete "$ClinicValuesFile"
  Delete "$ClinicPasswordFile"
  FileOpen $0 "$ClinicValuesFile" w
  FileWrite $0 "$ClinicNameEn$\r$\n"
  FileWrite $0 "$ClinicNameAr$\r$\n"
  FileWrite $0 "$ClinicCountry$\r$\n"
  FileWrite $0 "$ClinicOwnerEmail$\r$\n"
  FileClose $0
  FileOpen $0 "$ClinicPasswordFile" w
  FileWrite $0 "$ClinicPassword"
  FileClose $0
FunctionEnd
