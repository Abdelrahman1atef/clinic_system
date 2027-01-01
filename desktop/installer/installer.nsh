; T021 (079 WP-27): what this installer does beyond copying files, and the order it does it in.
;
; 1. The clinic itself: the database, the API, the worker, the gateway, the name and the certificate - the payload's own entry point,
;    `install-host.ps1`, which is the same file `.github/workflows/windows-setup.yml` runs on a runner with Git and Node taken off it. It runs here
;    because this is the one moment the installer is elevated, and because a second elevation for the same product reads as broken.
; 2. The clinic and its Owner: `bootstrap.js` through `create-owner.ps1`, with the answers the wizard page collected (`clinic-page.nsh`). Without this
;    the setup installs a clinic nobody can sign in to - which is what the first version of it did, and what the Owner found at the login screen.
; 3. The certificate, from `resources\trust-root.ps1`: the host's step 9 already trusts the root it generated, and this is the same script with the
;    same address. It is idempotent, and running it here is what covers an installation whose gateway came up after step 9 gave up on it.
;
; A failure in (1) means there is no clinic: the shell would open onto nothing. NSIS is a poor place to read a failure and report it, but it is the
; only place that can say so while the person is still looking at the setup, so it says it in one box - which step, what that means, and the log to
; send - and then finishes. It does not abort: a clinic with the product and no services can be helped by running the same setup again, and the
; script it runs is idempotent, while an install that stops half way leaves a person with nothing to open and nothing to send.
;
; The exit codes are the language, and they have three kinds of answer rather than one: 1-9 are the nine steps, 10 is the payload failing its own
; pre-flight check (a file missing from inside the setup, which is a fault in the download and never in the machine), and anything that is not a
; number is `nsExec` failing to start PowerShell at all - which the box must not render as "step error of 9".

!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "${__FILEDIR__}\generated\address.nsh"

; 079 (#153, #393): the folder page, stopped at the compiler rather than checked in a file.
;
; `electron-builder` inserts `MUI_PAGE_DIRECTORY` only inside `!ifdef allowToChangeInstallationDirectory`, and it defines that macro from
; `nsis.allowToChangeInstallationDirectory` in `desktop/package.json`. When that line went missing in a rebase, the setup still built, still installed
; and still passed every lane - because a lane that installs with `/S /D=` sets `$INSTDIR` without a page - and the clinic got a setup that asked no
; folder at all. This include is compiled by the same compiler, in the same pass, with the same defines as the setup, so a define that is missing is
; a build that fails, in the words the person reading the log needs.
;
; The uninstaller's pass has no pages of its own and is exempt.
!ifndef BUILD_UNINSTALLER
  !ifndef allowToChangeInstallationDirectory
    !error "the setup would ask no folder: allowToChangeInstallationDirectory is not defined, so electron-builder compiled no directory page. Set nsis.allowToChangeInstallationDirectory to true in desktop/package.json, and pass -DallowToChangeInstallationDirectory when compiling this file by hand (installer/harness.nsi)."
  !endif
!endif

; The installation the payload builds, which the clinic's services run from - **the folder the person chose on the directory page**, so it is a
; runtime value and not a define: a path compiled in here would install the services to one folder and the shell to another, which is worse than not
; offering the choice. `$ClinicRoot` is that folder and `$ClinicHost` is the `Host` folder inside it; `ResolveClinicPaths` sets both from `$INSTDIR`,
; in the page (which runs after the directory page), in `customInstall`, and again in `customUnInstall` from the uninstaller's own `$INSTDIR`.
;
; `CLINIC_ENV` and `OWNER_MARKER` are not here: the clinic's data and its configuration stay in `C:\ProgramData\Kelancare` whatever folder the
; program is installed into. Data that follows the app is a clinic that loses its patients on a reinstall at a new path.
Var ClinicRoot
Var ClinicHost
; How many attempts the removal of an earlier name's folder has made. Declared here, with the install's other variables, because the macro that uses it is
; expanded into the install section.
Var OldFolderTry
; #674: which of the reset tool's three files did not arrive, and the sentence the recovery-code box ends with, both set by WriteResetTool.
; Inside `BUILD_UNINSTALLER` they would be declared and never used - every reference is in the setup's own steps - and electron-builder compiles with
; `-WX`, so the uninstaller's pass failed on `warning 6001: Variable "ResetToolMissing" not referenced or never set`. A declaration belongs in the pass
; that uses it.
!ifndef BUILD_UNINSTALLER
Var ResetToolMissing
Var ResetToolNote
; #741: 1 once `RequireSetupElevation` has read the token. Declared in the pass that uses it, for the reason above.
Var IsSetupElevated
; #749: the arguments the backup answers add to the install-host call. A variable of its own rather than a scratch register: `$R6` is the
; specialty's in `customInit`, and a value that outlives the function that set it is the kind of defect this file has been bitten by before.
Var BackupArguments
; 079 (T030): `-NoSchema` for the install-host call when the setup was run with `/SKIPSCHEMA`. The update apply replaces the files and runs the
; migrations itself, in the phase its journal names before the step, so a setup that migrated during the replacement would leave a machine whose
; journal says `replacing` while the schema was half applied. Empty for every other run, which is every run a person or a lane makes.
Var SchemaArguments
; 079 (T030): and `-NoStart`, when the setup was run with `/NOSTART`. The apply stopped the clinic before it replaced the files; a setup that started
; it again would have the migrations run against a clinic that is answering, which is the state the fence exists to prevent.
Var StartArguments
; #920: 1 when this run is appointing an Owner on a clinic that is already here, rather than creating one. Set in `CreateOwnerStep` from the two facts
; that decide it: the database answered "no active Owner", and the clinic's own configuration is on the disk.
Var ClinicAppointOnly
; #920: whether the clinic's configuration was on the disk *before this run wrote anything*. The install writes `${CLINIC_ENV}` itself, so asking the disk
; after it has run answers "a clinic is here" on every machine, first install included - which is how a first install came to take the repair path and create
; no clinic at all.
Var ClinicEnvAtStart
Var ClinicAppointArgument
; #743: 1 when this computer already runs a clinic, and the evidence it was decided on - see `DetectExistingInstallation`. `$ClinicCheckLine` is what
; the `--has-owner` call answered, in words, so that the one machine where the question matters keeps a record of the answer.
Var ClinicInstalled
Var ClinicInstalledEvidence
Var ClinicCheckLine
Var ClinicCheckAtPages
Var ClinicPageIsUpgrade
; #920: 1 when the page on screen is the one that offers to appoint an Owner on a clinic that is already here and has none.
Var ClinicPageIsAppoint
; T029 (079 WP-06): what this machine is. "1" when the person answered that it joins a clinic on another computer, and then the address and the
; pairing code they gave; empty for the host, which is what this setup installed before this page existed. Every branch below keys on it, so a host
; install cannot reach the join path and a workstation install cannot reach the stack.
Var ClinicIsWorkstation
Var ClinicJoinAddress
Var ClinicJoinCode
!endif
; 1 once the uninstall has opened its own result file, so a macro shared with the setup knows whether `$9` is a handle it may seek.
Var UninstallResultOpen
!macro ResolveClinicPaths
  StrCpy $ClinicRoot "$INSTDIR"
  StrCpy $ClinicHost "$INSTDIR\Host"
!macroend

; The clinic's own configuration, the same file the services are started with.
!define CLINIC_ENV "C:\ProgramData\Kelancare\Configuration\.env"
; Written when this setup created the Owner - a cache of the answer, never the answer itself.
; 079 (#409): the setup writes the installation record from `${VERSION}`, which electron-builder defines from `desktop/package.json`. If it is ever
; missing, the setup would write a record naming no version and the gate would compare every update against nothing - so this is a compile error, not
; a runtime surprise.
!ifndef VERSION
  !error "electron-builder did not define VERSION: the installation record would name no version, and the update gate would refuse every update."
!endif

!define OWNER_MARKER "C:\ProgramData\Kelancare\Configuration\owner-created.txt"

; 079 (#592): the setup asks which language to run in before it does anything, and the uninstaller follows the same answer.
;
; The dialog is electron-builder's own: `displayLanguageSelector` in `desktop/package.json` makes it insert `MUI_LANGDLL_DISPLAY` at the top of
; `.onInit`, before the welcome page, and `installerLanguages` makes it load the two language files. What is here is the part electron-builder
; cannot know: where the answer is written down, so the uninstaller - a separate compile of this same script, run months later by somebody who was
; not there when it was chosen - starts in the same language.
;
; `HKLM` and not `HKCU`: this is a per-machine installation (`nsis.perMachine`), so the answer belongs to the machine rather than to the account
; that happened to run the setup. A clinic's administrator installing and its administrator uninstalling are often not the same Windows session.
;
; `MUI_LANGDLL_ALWAYSSHOW` in the setup's pass only: the question is asked every time a person runs the setup, and the uninstaller never asks it -
; it reads the answer. Defined outside `BUILD_UNINSTALLER`, it would make the uninstaller ask a second time, which is the one thing following the
; choice must not do.
!define MUI_LANGDLL_REGISTRY_ROOT "HKLM"
!define MUI_LANGDLL_REGISTRY_KEY "Software\KelanCare\Installer"
!define MUI_LANGDLL_REGISTRY_VALUENAME "Language"
!ifndef BUILD_UNINSTALLER
  !define MUI_LANGDLL_ALWAYSSHOW
!endif
!include "${__FILEDIR__}\clinic-page.nsh"
; T029 (079 WP-06): after `clinic-page.nsh`, because that file carries the `LANG_ARABIC` guard this page needs and the guard is
; compiled where it is written - a page included before it reaches the constant first and the compiler refuses the constant, not the page.
!include "${__FILEDIR__}\join-page.nsh"
!include "${__FILEDIR__}\backup-page.nsh"
!include "${__FILEDIR__}\setup-messages.nsh"

; 079 (#592): the words, in both languages the setup offers, and the two hooks that make the choice travel.
;
; `customHeader` is expanded by electron-builder's generated `installer.nsi` after `!insertmacro addLangs` - that is, after the language files are
; loaded - and before `.onInit`. That order is the whole reason this macro exists: a `LangString` written at the top of this file is compiled before
; any language is loaded, and this compiler answers `warning 7025: "${LANG_ENGLISH}" is not a valid language id`, which `-WX` turns into a failed build.
!macro customHeader
  !ifndef BUILD_UNINSTALLER
    !insertmacro ClinicPageStrings
    !insertmacro SpecialtyPageStrings
    !insertmacro BackupPageStrings
  !endif
  !insertmacro UninstallPageStrings
  !insertmacro SetupMessageStrings
  !define MUI_LANGDLL_WINDOWTITLE "$(LangPickTitle)"
  !define MUI_LANGDLL_INFO "$(LangPickInfo)"
!macroend

; The question itself. It is drawn by the LangDLL plug-in, so its two lines are the only text here that is not on a page of our own; they are still
; translated, because a person who reads Arabic should not meet the first window of the setup in English.
!macro UninstallPageStrings
  LangString LangPickTitle ${LANG_ENGLISH} "KelanCare - choose the language"
  LangString LangPickTitle ${LANG_ARABIC} "KelanCare - اختر اللغة"
  LangString LangPickInfo ${LANG_ENGLISH} "Choose the language for the setup. The uninstaller uses the same one."
  LangString LangPickInfo ${LANG_ARABIC} "اختر لغة التثبيت. ستستخدم أداة الإزالة اللغة نفسها."

  LangString UnDataTitle ${LANG_ENGLISH} "Remove KelanCare"
  LangString UnDataTitle ${LANG_ARABIC} "إزالة KelanCare"
  LangString UnDataSubtitle ${LANG_ENGLISH} "The clinic's data stays on this computer unless you say otherwise here."
  LangString UnDataSubtitle ${LANG_ARABIC} "تبقى بيانات العيادة على هذا الجهاز ما لم تختر غير ذلك هنا."

  LangString UnDataIntro ${LANG_ENGLISH} "Removing the program does not remove the clinic's data. The patients, the visits, the invoices and the documents you uploaded stay in C:\ProgramData\Kelancare, so installing KelanCare again on this computer finds them where you left them, with the same sign-in."
  LangString UnDataIntro ${LANG_ARABIC} "إزالة البرنامج لا تحذف بيانات العيادة. يبقى المرضى والزيارات والفواتير والمستندات التي رفعتها في C:\ProgramData\Kelancare، فإذا ثبّتت KelanCare مرة أخرى على هذا الجهاز وجدتها كما تركتها، بنفس بيانات الدخول."

  LangString UnDataKeeping ${LANG_ENGLISH} "Keeping them is what this setup does unless you tick the box below. The program's own folder goes either way. The database engine lives with the clinic's data in C:\ProgramData\Kelancare, so it stays when the data stays and goes when the data goes."
  LangString UnDataKeeping ${LANG_ARABIC} "الإبقاء عليها هو ما يفعله هذا التثبيت ما لم تضع علامة في المربع أدناه. مجلد البرنامج نفسه يُحذف في الحالتين. محرك قاعدة البيانات يعيش مع بيانات العيادة في C:\ProgramData\Kelancare، فيبقى ببقاء البيانات ويذهب بذهابها."

  LangString UnDataCheckbox ${LANG_ENGLISH} "Delete the clinic's data from this computer as well"
  LangString UnDataCheckbox ${LANG_ARABIC} "احذف بيانات العيادة من هذا الجهاز أيضًا"

  LangString UnDataWarning ${LANG_ENGLISH} "That deletes the patients, the visits, the invoices and the uploaded documents, and there is no copy of them anywhere else. If you are sure, type DELETE in the box."
  LangString UnDataWarning ${LANG_ARABIC} "هذا يحذف المرضى والزيارات والفواتير والمستندات المرفوعة، ولا توجد نسخة منها في أي مكان آخر. إن كنت متأكدًا فاكتب DELETE في المربع."

  LangString UnDataWrongWord ${LANG_ENGLISH} "To delete the clinic's data, type DELETE in the box - the whole word, in capitals.$\r$\n$\r$\nIf you would rather keep it, untick the box: the data stays on this computer and installing again finds it."
  LangString UnDataWrongWord ${LANG_ARABIC} "لحذف بيانات العيادة اكتب DELETE في المربع - الكلمة كاملة وبحروف كبيرة.$\r$\n$\r$\nوإن كنت تفضّل الإبقاء عليها فأزل العلامة من المربع: تبقى البيانات على هذا الجهاز ويجدها التثبيت التالي."

  LangString UnDataConfirm ${LANG_ENGLISH} "Delete everything this installation put on this machine?$\r$\n$\r$\nThe clinic goes: its patients, visits, invoices and the documents that were uploaded, and the database they are in. Its backups go - every copy under C:\ProgramData\Kelancare, including the recovery keys that would let a backup be read. Its licence state and its signing secrets go with them. The program, its services, its certificate, its hosts entry and the shell's own profile go too.$\r$\n$\r$\nThere is no copy of any of this anywhere else on this machine, and it cannot be undone. A backup you keep on an external disk or on another machine is not touched by this.$\r$\n$\r$\nType DELETE in the box to confirm."
  LangString UnDataConfirm ${LANG_ARABIC} "حذف كل ما وضعه هذا التثبيت على هذا الجهاز؟$\r$\n$\r$\nتُحذف العيادة: المرضى والزيارات والفواتير والمستندات التي رُفعت، وقاعدة البيانات التي تحفظها. وتُحذف نسخها الاحتياطية - كل نسخة تحت C:\ProgramData\Kelancare، ومعها مفاتيح الاسترداد التي بها تُقرأ النسخة. ويُحذف معها سجل الترخيص وأسرار التوقيع. ويُحذف البرنامج وخدماته وشهادته وسطر الاسم في ملف hosts وملف تعريف الواجهة أيضًا.$\r$\n$\r$\nلا توجد نسخة من أي من ذلك في مكان آخر على هذا الجهاز، ولا يمكن التراجع. أما النسخة الاحتياطية التي تحفظها على قرص خارجي أو على جهاز آخر فلا يمسّها هذا.$\r$\n$\r$\nاكتب DELETE في المربع للتأكيد."
!macroend

; #592: the uninstaller runs in the language the setup was answered in. A plain registry read rather than `MUI_UNGETLANGUAGE`: that macro shows the
; language dialog when the value is missing, and a person removing the program is not being asked to choose again - an installation made before this
; change simply uninstalls in the default language, which is English.
!macro customUnInit
  ReadRegStr $0 "${MUI_LANGDLL_REGISTRY_ROOT}" "${MUI_LANGDLL_REGISTRY_KEY}" "${MUI_LANGDLL_REGISTRY_VALUENAME}"
  ${If} $0 != ""
    StrCpy $LANGUAGE $0
  ${EndIf}
!macroend

; The clinic's details, checked by the same function the page uses, without a window: the Windows lane runs the compiled setup with
; `/VALIDATEANSWERS` and one set of answers per case, and reads which field was refused from a file rather than from a box nobody can click. It is
; the only way to prove the page's refusals in a lane, and it runs in seconds because it stops before anything is installed.
; Everything from here to the install macro belongs to the pass that installs: electron-builder compiles this script twice, and in the uninstaller's pass
; these functions are never called - which is `warning 6010`, and that compile treats a warning as an error.
!ifndef BUILD_UNINSTALLER

; #741: the setup installs services, writes under `Program Files` and `ProgramData` and edits the machine's hosts file, so it can only run in a process
; whose token is elevated. `nsis.perMachine` makes electron-builder compile `RequestExecutionLevel admin`, and Windows asks for it before `.onInit` runs -
; this is the second line of that defence, for the setup whose manifest did not survive (a repackaged file, a policy that strips it, a wrapper that
; re-launches it): the person is told in their own language, in the first second, instead of reading a log to learn that step 1 of 9 stopped.
;
; `TokenElevation` and not `UserInfo::GetAccountType`: that plugin answers whether the *account* is an administrator, and an administrator's filtered
; token carries the group deny-only - which is exactly the case this has to catch. Nothing here touches the machine.
Function RequireSetupElevation
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  StrCpy $IsSetupElevated "0"
  System::Call 'kernel32::GetCurrentProcess() p .r0'
  System::Call 'kernel32::OpenProcessToken(p r0, i 0x0008, *p .r1) i .r2'
  ${If} $2 != 0
    ; TokenElevation (20) is a DWORD, and it is nonzero when the token is elevated.
    System::Call 'advapi32::GetTokenInformation(p r1, i 20, *i .r3, i 4, *i .r4) i .r5'
    ${If} $5 != 0
      StrCpy $IsSetupElevated "$3"
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r1)'
  ${EndIf}
  ${If} $IsSetupElevated == "0"
    ; A silent install has nobody to read a box, and a box in a script waits forever for a click: there the exit code is the whole answer.
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "$(MsgNeedAdministrator)"
    ${EndIf}
    SetErrorLevel 5
    Quit
  ${EndIf}
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

; #743: the page decision, answered in a file instead of on a page. Called only by `/CLINICMODE`, from `.onInit`, before any file is written.
; It reports the decision and the two facts it was made on, because the interesting case is the one where they disagree - a program in the folder and
; no clinic's configuration beside it, or the other way round.
Function ReportClinicMode
  Push $0
  Push $1
  !insertmacro ResolveClinicPaths
  Call DetectExistingInstallation
  ; The decision is chosen into $1 and written once, so the byte order mark is the two bytes immediately before the first line of text: the reader sniffs
  ; for it, and a mark with a branch between it and the text is the shape the installer's own case refuses.
  StrCpy $1 "mode: setup$\r$\n"
  ${If} $ClinicInstalled == "1"
    StrCpy $1 "mode: upgrade$\r$\n"
  ${EndIf}
  FileOpen $0 "$TEMP\kelancare-clinic-mode.txt" w
  FileWriteByte $0 0xFF
  FileWriteByte $0 0xFE
  FileWriteUTF16LE $0 "$1"
  FileWriteUTF16LE $0 "evidence: $ClinicInstalledEvidence$\r$\n"
  FileWriteUTF16LE $0 "install folder: $INSTDIR$\r$\n"
  FileClose $0
  Pop $1
  Pop $0
FunctionEnd

Function ValidateAnswersFromEnvironment
  ReadEnvStr $ClinicNameEn "KELANCARE_CLINIC_NAME"
  ReadEnvStr $ClinicNameAr "KELANCARE_CLINIC_NAME_AR"
  ReadEnvStr $ClinicCountry "KELANCARE_CLINIC_COUNTRY"
  ; 079: the specialty's slug. Unset is not a refusal - a silent install that names none gets dentistry, which is what every install was before this line.
  ReadEnvStr $ClinicSpecialty "KELANCARE_CLINIC_SPECIALTY"
  ReadEnvStr $ClinicOwnerEmail "KELANCARE_OWNER_EMAIL"
  ReadEnvStr $ClinicOwnerName "KELANCARE_OWNER_NAME"
  ReadEnvStr $ClinicPassword "KELANCARE_OWNER_PASSWORD"
  ReadEnvStr $ClinicPasswordAgain "KELANCARE_OWNER_PASSWORD_AGAIN"
  ; One password unless the case is about the two not matching, which is why there is a sixth variable at all.
  ${If} $ClinicPasswordAgain == ""
    StrCpy $ClinicPasswordAgain $ClinicPassword
  ${EndIf}
  Call ValidateClinicAnswers

  FileOpen $0 "$TEMP\kelancare-validate-result.txt" w
  ${If} $ClinicError == ""
    FileWrite $0 "result: accepted$\r$\n"
  ${Else}
    FileWrite $0 "result: refused$\r$\n"
    FileWrite $0 "field: $ClinicErrorField$\r$\n"
    ; The sentence is written whole except its blank line: the file is read line by line, and a sentence that is itself three lines would be
    ; read as three facts.
    StrCpy $1 $ClinicError 400
    StrCpy $3 0
    StrLen $4 $1
    ${Do}
      ${If} $3 >= $4
        ${ExitDo}
      ${EndIf}
      StrCpy $5 "$1" 2 $3
      ${If} $5 == "$\r$\n"
        StrCpy $1 $1 $3
        ${ExitDo}
      ${EndIf}
      IntOp $3 $3 + 1
    ${Loop}
    FileWrite $0 "sentence: $1$\r$\n"
  ${EndIf}
  FileClose $0
FunctionEnd

!macro customInit
  ; #592: the language dialog has already run - electron-builder puts `MUI_LANGDLL_DISPLAY` at the top of `.onInit` - so the answer is in `$LANGUAGE`
  ; and this writes it down for the uninstaller. `IfAbort` inside the macro keeps it from saving a language nobody chose.
  !insertmacro MUI_LANGDLL_SAVELANGUAGE
  ; `/VALIDATEANSWERS` is not an installation: it answers, writes the answer, and leaves. It is checked before anything else in `.onInit` so it
  ; cannot touch an installed clinic on a runner that already has one.
  ; Found by looking, not by a plugin: the same reason as `IsInSet` in the page - the compiler that builds this is NSIS 3.0.4.1, and its StrFunc has no
  ; `${Using:}` form. Sixteen characters, one position at a time.
  ${GetParameters} $R9
  StrCpy $R8 ""
  StrCpy $R6 0
  StrLen $R7 $R9
  ${Do}
    ${If} $R6 >= $R7
      ${ExitDo}
    ${EndIf}
    StrCpy $R5 "$R9" 16 $R6
    ${If} $R5 == "/VALIDATEANSWERS"
      StrCpy $R8 "1"
      ${ExitDo}
    ${EndIf}
    IntOp $R6 $R6 + 1
  ${Loop}
  ${If} $R8 != ""
    Call ValidateAnswersFromEnvironment
    ${If} $ClinicError == ""
      SetErrorLevel 0
    ${Else}
      SetErrorLevel 1
    ${EndIf}
    Quit
  ${EndIf}
  ; #920: the one fact that cannot be read later. The install writes `${CLINIC_ENV}` before `CreateOwnerStep` decides whether the clinic it is looking at
  ; was already here, so the question is asked here, before anything is written.
  StrCpy $ClinicEnvAtStart ""
  ${If} ${FileExists} "${CLINIC_ENV}"
    StrCpy $ClinicEnvAtStart "1"
  ${EndIf}
  ; #743: the page decision, answered without a window. A silent install skips every page, so the one question the wizard asks first - "is this
  ; computer already running a clinic?" - could not be checked by any lane: the in-place setup the Windows lane runs is `/S`, and a setup that never
  ; shows a page never runs the function that decides one. `/CLINICMODE` runs `DetectExistingInstallation`, writes the answer and what it was decided
  ; on to a file, and leaves before anything is installed - the same shape as `/VALIDATEANSWERS` above, and for the same reason.
  ;
  ; Eleven characters, one position at a time: this compiler is NSIS 3.0.4.1 and its StrFunc has no `${Using:}` form, which is why the scan above is
  ; written by hand too.
  StrCpy $R8 ""
  StrCpy $R6 0
  StrLen $R7 $R9
  ${Do}
    ${If} $R6 >= $R7
      ${ExitDo}
    ${EndIf}
    StrCpy $R5 "$R9" 11 $R6
    ${If} $R5 == "/CLINICMODE"
      StrCpy $R8 "1"
      ${ExitDo}
    ${EndIf}
    IntOp $R6 $R6 + 1
  ${Loop}
  ${If} $R8 != ""
    Call ReportClinicMode
    SetErrorLevel 0
    Quit
  ${EndIf}
  ; 079 (T030): `/SKIPSCHEMA`, eleven characters, one position at a time - this compiler is NSIS 3.0.4.1 and its StrFunc has no `${Using:}` form, for
  ; the reason the two scans above are written by hand. It is not an installation either: it is read here and passed to install-host below, so a
  ; setup run by the update apply leaves the schema to the apply's own phase.
  StrCpy $SchemaArguments ""
  StrCpy $R8 ""
  StrCpy $R6 0
  StrLen $R7 $R9
  ${Do}
    ${If} $R6 >= $R7
      ${ExitDo}
    ${EndIf}
    StrCpy $R5 "$R9" 11 $R6
    ${If} $R5 == "/SKIPSCHEMA"
      StrCpy $SchemaArguments " -NoSchema"
      ${ExitDo}
    ${EndIf}
    IntOp $R6 $R6 + 1
  ${Loop}
  ; 079 (T030): `/NOSTART`, eight characters, the same hand-written scan. The services are registered and left stopped, and the apply's own
  ; `starting` phase brings them up after the schema.
  StrCpy $StartArguments ""
  StrCpy $R8 ""
  StrCpy $R6 0
  StrLen $R7 $R9
  ${Do}
    ${If} $R6 >= $R7
      ${ExitDo}
    ${EndIf}
    StrCpy $R5 "$R9" 8 $R6
    ${If} $R5 == "/NOSTART"
      StrCpy $StartArguments " -NoStart"
      ${ExitDo}
    ${EndIf}
    IntOp $R6 $R6 + 1
  ${Loop}
  ; #741: before the pages, before any file, before any registry key of this installation is written - and after the two lines above, because a message
  ; about administrator rights is worth nothing in a language the person did not choose, and `/VALIDATEANSWERS` writes one file in $TEMP and leaves.
  Call RequireSetupElevation
!macroend

; The wizard's pages: what this machine is, the clinic's details, then its specialty and its backups (079). Silent installs skip all of them, and
; `CreateOwnerStep` then takes the same values from the environment.
!macro customPageAfterChangeDir
  ; The directory page runs before this page, so `ClinicPageCreate` reads `$INSTDIR` there - in a function, because a macro at the top of this one is expanded
  ; at script scope and NSIS refuses `StrCpy` there ("not valid outside Section or Function").
  ; T029 (079 WP-06): first, because the answer decides whether the three pages below are shown at all.
  Page custom JoinPageCreate JoinPageLeave
  ; The two fields a workstation needs, on a page of their own. A machine that holds the clinic has no address and no code to be told, so it never
  ; reaches this page (`JoinDetailsPageCreate` aborts before it draws anything) - and the fields are therefore not on its screen, not in its tab
  ; order, and not there to be typed into and dropped. The owner met the one-page version, which drew both boxes in both modes.
  Page custom JoinDetailsPageCreate JoinDetailsPageLeave
  Page custom ClinicPageCreate ClinicPageLeave
  ; 079: the specialty on a page of its own. It comes second because the clinic page writes none of the values file - this page writes all six lines, the
  ; specialty being the last of them - and because a clinic that already has an Owner skips both.
  Page custom SpecialtyPageCreate SpecialtyPageLeave
  ; 079 (#749): the backups, third. This page writes two files of its own and none of the clinic's values, so it can follow the specialty without
  ; either page's writer depending on the other's order; the service that uses these answers is installed in the same run.
  Page custom BackupPageCreate BackupPageLeave
  ; Each page's header text is a function defined here, not in the page's own files: this macro is expanded after MUI2 has been included, and the page
  ; files are compiled before it.
  !insertmacro ClinicHeaderFunction
  !insertmacro SpecialtyHeaderFunction
  !insertmacro BackupHeaderFunction
!macroend

; One handle, opened at the start of the install and closed at the end: the file is written in order and nothing re-opens it. Opening it again
; for every line looked simpler and was wrong in the build - the result file came back with the beginnings of earlier lines overwritten, so the
; one account a silent install leaves was unreadable exactly when it was needed. `$6` is the handle and nothing else may use it.
; A value read from a file keeps the line's terminator, and anything that writes it into another file turns that terminator into a blank line. One
; macro, used at the single place values are read, rather than a trim in every reader that might forget.
!macro TrimTrailingNewline VAR
  ${Do}
    StrCpy $R9 "${VAR}" 2 -2
    ${If} $R9 == "$\r$\n"
      StrCpy ${VAR} "${VAR}" -2
    ${Else}
      StrCpy $R9 "${VAR}" 1 -1
      ${If} $R9 == "$\r"
      ${OrIf} $R9 == "$\n"
        StrCpy ${VAR} "${VAR}" -1
      ${Else}
        ${ExitDo}
      ${EndIf}
    ${EndIf}
  ${Loop}
!macroend

!macro AppendResultLine LINE
  FileWriteUTF16LE $6 "${LINE}$\r$\n"
  ; `FileWrite` buffers: without this, the file only reaches the disk when the handle closes, and a setup killed half way through - the case this file
  ; exists for - leaves nothing at all. Seeking to the end it is already at pushes the buffer out and keeps the single handle.
  FileSeek $6 0 END
!macroend

; 079 (#153): is there an Owner on this computer? The database answers, not a file: a marker left behind by a clinic whose Owner was deleted, or whose
; database was restored from a backup taken before the Owner existed, is exactly the case where trusting the file would skip the page and report a
; successful install with nobody able to sign in.
;
; 0 = an Owner exists, 1 = none, 2 = cannot tell (no runtime yet, no database, or it is not up). "Cannot tell" is not "exists": a first install has no
; runtime to ask with, and its page must appear.
Function AskHasOwner
  ; #743: what this answered, in words, for the result file. The answer decided a page and the page is the first thing a person sees, so "the setup
  ; asked again" has to be answerable from the machine afterwards - and it was not: this call's output was popped and dropped, and the exit code was
  ; kept in `$2` where the next page overwrote it.
  StrCpy $ClinicCheckLine ""
  ${IfNot} ${FileExists} "$ClinicHost\node\node.exe"
    StrCpy $2 "2"
    StrCpy $ClinicCheckLine "no runtime to ask with: $ClinicHost\node\node.exe is not there"
    Return
  ${EndIf}
  ; Bounded: on a repair install whose database is down, the connect is a timeout rather than an answer, and the page must not look hung while it
  ; waits. A timeout lands in the same branch as any other failure - "cannot tell", which shows the page.
  ; #743: 15 seconds was the bound, and a cold start of this CLI on a machine whose antivirus is reading a 700 MB unsigned install is exactly when it
  ; expires - which reads as "cannot tell" and shows the page. 60 seconds is the compromise: long enough for that first run, short enough that a
  ; database that will never answer does not look like a hung setup.
  nsExec::ExecToStack /TIMEOUT=60000 '"$ClinicHost\node\node.exe" "--env-file=${CLINIC_ENV}" "$ClinicHost\app\dist\cli\bootstrap.js" --has-owner'
  Pop $2
  ; The output too: `ExecToStack` leaves it on the stack, and a stack that grows by one string on every page create is a defect that shows up as a
  ; crash on the tenth page and nowhere else.
  Pop $R0
  ${If} $2 == "timeout"
    StrCpy $ClinicCheckLine "no answer within 60 seconds (the clinic's database did not reply)"
  ${Else}
    StrCpy $ClinicCheckLine "answered $2: $R0"
  ${EndIf}
  ${If} $2 != 0
  ${AndIf} $2 != 1
    StrCpy $2 "2"
  ${EndIf}
FunctionEnd

; #743: is this computer already running a clinic? The question the pages ask *before* they ask the database, because it has to be answerable on a
; machine whose own copy of the program is the one thing that cannot answer.
;
; `AskHasOwner` runs the CLI the previous install left behind, so on the first upgrade of an installation made before that CLI knew the question
; (`--has-owner`, #353) it answers "refused" - which reads as "no Owner" - and the wizard asks a clinic that exists to describe itself again. Two
; facts on the disk settle it without running anything:
;
;   * `${CLINIC_ENV}` - the clinic's own configuration, written by the host install and the file every service starts with. Its presence is what
;     "this computer already has a clinic" means, and it is the witness the pages decide on: a clinic whose data was deleted with the uninstall's
;     data box has no file here, and must be asked for again;
;   * `$ClinicHost\node\node.exe` - the program in the folder being installed into. Not the decision, because a person may choose a new folder on a
;     machine that already runs a clinic (and then the clinic is still kept), but it is recorded: "the program was here and its configuration was
;     not" is a machine somebody half-removed, and a support reader needs to see that rather than guess it.
;
; `$ClinicInstalled` is 1 when the configuration is there, and `$ClinicInstalledEvidence` says what was found either way.
Function DetectExistingInstallation
  StrCpy $ClinicInstalled ""
  StrCpy $ClinicInstalledEvidence ""
  ${If} ${FileExists} "${CLINIC_ENV}"
    StrCpy $ClinicInstalled "1"
    StrCpy $ClinicInstalledEvidence "${CLINIC_ENV}"
  ${EndIf}
  ${If} ${FileExists} "$ClinicHost\node\node.exe"
    ${If} $ClinicInstalledEvidence == ""
      StrCpy $ClinicInstalledEvidence "$ClinicHost\node\node.exe (no configuration beside it)"
    ${Else}
      StrCpy $ClinicInstalledEvidence "$ClinicInstalledEvidence and $ClinicHost\node\node.exe"
    ${EndIf}
  ${EndIf}
  ${If} $ClinicInstalledEvidence == ""
    StrCpy $ClinicInstalledEvidence "nothing: no ${CLINIC_ENV} and no $ClinicHost\node\node.exe"
  ${EndIf}
FunctionEnd

; Writes the two files `create-owner.ps1` reads. The page has already written them when it ran; a silent install writes them here from the
; environment, so the same code path creates the clinic either way.
Function WriteClinicValues
  ${If} $ClinicCountry == ""
    StrCpy $ClinicCountry "EG"
  ${EndIf}
  ; 079: the sixth line, the specialty's slug. A silent install that names none writes the default, so the file always carries one - an install that
  ; recorded no specialty would run every module, which is the state this asks the question to end.
  ${If} $ClinicSpecialty == ""
    StrCpy $ClinicSpecialty "dentistry"
  ${EndIf}
  Delete "$ClinicValuesFile"
  Delete "$ClinicPasswordFile"
  ; UTF-16 with a byte order mark, for the reason `clinic-page.nsh` records at its own writer: `FileWrite` converts to the system code page and a name
  ; outside it becomes one `?` per character, and `FileWriteUTF16LE` writes no mark of its own.
  FileOpen $0 "$ClinicValuesFile" w
  FileWriteByte $0 0xFF
  FileWriteByte $0 0xFE
  FileWriteUTF16LE $0 "$ClinicNameEn$\r$\n"
  FileWriteUTF16LE $0 "$ClinicNameAr$\r$\n"
  FileWriteUTF16LE $0 "$ClinicCountry$\r$\n"
  FileWriteUTF16LE $0 "$ClinicOwnerEmail$\r$\n"
  FileWriteUTF16LE $0 "$ClinicOwnerName$\r$\n"
  FileWriteUTF16LE $0 "$ClinicSpecialty$\r$\n"
  FileClose $0
  FileOpen $0 "$ClinicPasswordFile" w
  FileWriteByte $0 0xFF
  FileWriteByte $0 0xFE
  FileWriteUTF16LE $0 "$ClinicPassword"
  FileClose $0
FunctionEnd

; The clinic and its Owner. Called after the host install has succeeded - the API it talks to is the one that install just started.
; What it records is that an Owner was created and for which address - no secret, and nothing a reader of the clinic's data folder does not already
; have. UTF-16 with a byte order mark like the two files above, because the address is
; a clinic-supplied value and an address outside the code page would reach this record as question marks.
;
; #743: and it is only written when there is an address to write. An upgrade does not ask for the clinic, so on an upgrade this run has no address -
; and writing one anyway would replace the clinic's own record with "owner: ", which is the one thing in that folder that says who the Owner is.
Function WriteOwnerMarker
  ${If} $ClinicOwnerEmail == ""
    DetailPrint "The Owner's address was not asked for on this run, so the record of it was left as it was."
    Return
  ${EndIf}
  CreateDirectory "C:\ProgramData\Kelancare\Configuration"
  FileOpen $3 "${OWNER_MARKER}" w
  FileWriteByte $3 0xFF
  FileWriteByte $3 0xFE
  FileWriteUTF16LE $3 "owner: $ClinicOwnerEmail$\r$\n"
  FileClose $3
FunctionEnd

; 079 (#531): the code that lets a clinic reset its own administrator password, and the Start-menu shortcut that asks for it.
;
; Written once, at the moment the clinic is created: a setup run a second time must not replace a code the clinic has already written down and pinned
; to a wall. The step writes the file, restricts it to administrators and reads the restriction back - `create-recovery-code.ps1` owns all three - and
; this function's job is to put the value in front of the person, because a recovery code nobody wrote down is a recovery code the clinic has lost.
;
; The failure path matters as much as the success one: a clinic whose code was not written is a clinic whose only way back in is a restore from
; backup, and the person has to know that at the end of the install rather than on the morning they cannot sign in.
Function WriteRecoveryCode
  ; #674: the tool is copied and checked first, because both boxes below name it - the recovery-code box says where it is, and the shortcut box says it
  ; is there. A sentence about the tool is only true if the copy has already been checked when the sentence is shown.
  Call WriteResetTool
  ; A code that is already there is the clinic's, and this run does not get to replace it: somebody wrote it down, and the sheet in the drawer is the
  ; only copy until it is used. The repair case is the other way round - an installation made before this feature has no file at all, and gets one.
  ${If} ${FileExists} "C:\ProgramData\Kelancare\Configuration\recovery-code.txt"
    DetailPrint "This installation already has a recovery code; it was not replaced."
    !insertmacro AppendResultLine "recovery code: kept - this installation already had one, and it was not replaced"
    Return
  ${EndIf}
  DetailPrint "Writing the recovery code..."
  nsExec::ExecToStack /TIMEOUT=120000 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\payload\deploy\windows\setup\create-recovery-code.ps1" -NodeExe "$ClinicHost\node\node.exe" -CliScript "$ClinicHost\app\dist\recovery\recovery-code-cli.js" -EnvFile "${CLINIC_ENV}" -OwnerEmail "$ClinicOwnerEmail" -WorkDir "$ClinicHost\app"'
  Pop $0
  Pop $7
  ${If} $0 == 0
  ${AndIf} ${FileExists} "$TEMP\kelancare-recovery-code.txt"
    ClearErrors
    FileOpen $8 "$TEMP\kelancare-recovery-code.txt" r
    FileRead $8 $R0
    FileClose $8
    Delete "$TEMP\kelancare-recovery-code.txt"
    ; The line ending the step wrote, not part of the code.
    StrCpy $R0 $R0 -2
    ; A twelve-character code read off a box in the middle of an installation is a transcription error waiting to happen, and this setup used to answer that
    ; by putting the code on the clipboard. That is the wrong trade for a credential: Windows keeps a clipboard history (Win+V) that survives a reboot, and a
    ; machine with clipboard sync on copies the entry off the computer - so clearing the clipboard when the box closes would empty the clipboard and leave the
    ; history entry behind. The setup does not touch the clipboard at all. The code is in the administrators-only file this box names, and opening that file to
    ; copy it is the person's own decision rather than one this setup makes for them.
    ; Not the code itself: the result file is the file a clinic is asked to send us, and the install log is printed into a CI job. The code is in the box
    ; in front of the person and in the administrators-only file, and nowhere a support message carries it.
    !insertmacro AppendResultLine "recovery code: written - see C:\ProgramData\Kelancare\Configuration\recovery-code.txt (administrators only)"
    !insertmacro AppendResultLine "recovery code file: C:\ProgramData\Kelancare\Configuration\recovery-code.txt (administrators only)"
    !insertmacro AppendResultLine "recovery: write the code down - if the code and that file are both lost, the way back in is a restore from backup"
    !insertmacro AppendResultLine "recovery: the clipboard was not touched - Windows keeps a clipboard history and sync copies it off the machine"
    DetailPrint "The recovery code was written to C:\ProgramData\Kelancare\Configuration\recovery-code.txt (administrators only). It is shown in the box that follows and is not put on the clipboard; this log and the result file name the file rather than the code."
    ${IfNot} ${Silent}
      MessageBox MB_ICONINFORMATION|MB_OK "$(MsgRecoveryCode)"
    ${EndIf}
  ${Else}
    !insertmacro AppendResultLine "recovery code: NOT written - create-recovery-code.ps1 exited $0"
    !insertmacro AppendResultLine "$7"
    DetailPrint "The recovery code was not written: create-recovery-code.ps1 exited $0."
    ${IfNot} ${Silent}
      MessageBox MB_ICONEXCLAMATION|MB_OK "$(MsgRecoveryCodeNotWritten)"
    ${EndIf}
  ${EndIf}
FunctionEnd

; 079 (#531): the tool that does the reset, and the Start-menu shortcut that runs it with the rights it needs. Written on every run, including an
; upgrade: the files are this version's, and an installation made before the feature has neither of them.
;
; **Into `Host\bin`, not left in the payload.** The payload is removed at the end of a successful install - a gigabyte beside the program the clinic never
; asked to keep - so a shortcut pointing into it would open a file that is gone by the time anybody needs it, and the modal that says "the Start menu has
; a shortcut for this" would be a promise the machine does not keep. This is the step that makes that sentence true.
Function WriteResetTool
  CreateDirectory "$ClinicHost\bin"
  CopyFiles /SILENT "$INSTDIR\resources\payload\deploy\windows\setup\reset-admin.ps1" "$ClinicHost\bin"
  CopyFiles /SILENT "$INSTDIR\resources\payload\deploy\windows\setup\recovery-code-acl.ps1" "$ClinicHost\bin"
  CopyFiles /SILENT "$INSTDIR\resources\payload\deploy\windows\setup\reset-admin.cmd" "$ClinicHost\bin"
  ; The tool is asserted here, not assumed, and **file by file**: `reset-admin.cmd` only starts `reset-admin.ps1`, so a setup that checked the one and
  ; not the other reports a tool that cannot run. A copy that did not happen is a shortcut to nothing, and the setup is the last place that can say so.
  StrCpy $ResetToolMissing ""
  ${IfNot} ${FileExists} "$ClinicHost\bin\reset-admin.cmd"
    StrCpy $ResetToolMissing "reset-admin.cmd"
  ${EndIf}
  ${IfNot} ${FileExists} "$ClinicHost\bin\reset-admin.ps1"
    ${If} $ResetToolMissing == ""
      StrCpy $ResetToolMissing "reset-admin.ps1"
    ${Else}
      StrCpy $ResetToolMissing "$ResetToolMissing, reset-admin.ps1"
    ${EndIf}
  ${EndIf}
  ${IfNot} ${FileExists} "$ClinicHost\bin\recovery-code-acl.ps1"
    ${If} $ResetToolMissing == ""
      StrCpy $ResetToolMissing "recovery-code-acl.ps1"
    ${Else}
      StrCpy $ResetToolMissing "$ResetToolMissing, recovery-code-acl.ps1"
    ${EndIf}
  ${EndIf}

  ; **Nothing is written when the tool is incomplete.** A shortcut to a file that is not there is worse than no shortcut: the operator writes the path
  ; down beside the recovery code and finds out it was wrong on the morning the administrator password is lost.
  ${If} $ResetToolMissing != ""
    StrCpy $ResetToolNote "The tool that uses this code could not be copied onto this computer: $ResetToolMissing is missing from $ClinicHost\bin."
    !insertmacro AppendResultLine "reset tool: NOT written - $ResetToolMissing is missing from $ClinicHost\bin"
    !insertmacro AppendResultLine "reset shortcut: NOT written - the tool it would point at is incomplete"
    DetailPrint "The reset tool was not copied into $ClinicHost\bin: $ResetToolMissing."
    ${IfNot} ${Silent}
      MessageBox MB_ICONEXCLAMATION|MB_OK "$(MsgResetToolMissing)"
    ${EndIf}
    Return
  ${EndIf}
  StrCpy $ResetToolNote "This setup puts the reset tool in $ClinicHost\bin: run reset-admin.cmd there, and Windows asks for administrator rights when it does."
  !insertmacro AppendResultLine "reset tool: $ClinicHost\bin\reset-admin.cmd, beside the rule that restricts the code file"

  ; **Both paths go in a file, not on the command line.** The installation folder can be Arabic - this product has installed into
  ; `D:\Programing\عيادة النصر\KelanCare` - and a command line crosses the console's code page on its way to the child: the target arrives truncated at
  ; its first space, or with its letters replaced by question marks, and no shortcut is written. `create-owner.ps1` takes the clinic's values in a UTF-16
  ; file for exactly this reason; this is the same input through the same route.
  FileOpen $8 "$TEMP\kelancare-shortcut.txt" w
  FileWriteByte $8 0xFF
  FileWriteByte $8 0xFE
  FileWriteUTF16LE $8 "$SMPROGRAMS\KelanCare\Reset the administrator password.lnk$\r$\n"
  FileWriteUTF16LE $8 "$ClinicHost\bin\reset-admin.cmd$\r$\n"
  FileClose $8
  nsExec::ExecToStack /TIMEOUT=60000 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\payload\deploy\windows\setup\new-elevated-shortcut.ps1" -ValuesFile "$TEMP\kelancare-shortcut.txt"'
  Pop $0
  Pop $7
  Delete "$TEMP\kelancare-shortcut.txt"
  ${If} $0 == 0
    !insertmacro AppendResultLine "reset shortcut: $SMPROGRAMS\KelanCare\Reset the administrator password.lnk, and Windows is asked for administrator rights when it runs"
  ${Else}
    !insertmacro AppendResultLine "reset shortcut: NOT written - new-elevated-shortcut.ps1 exited $0"
    !insertmacro AppendResultLine "$7"
    DetailPrint "The reset shortcut was not written: new-elevated-shortcut.ps1 exited $0."
    ; **The operator is told, and the install is not failed.** The tool is in `Host\bin` and runs by hand, so the clinic is not locked out - but an install
    ; that says it succeeded while a promised way back in is missing is the defect this whole step exists to avoid, and silence is the only unacceptable
    ; answer. What it must not do is claim a shortcut that is not there.
    ${IfNot} ${Silent}
      MessageBox MB_ICONEXCLAMATION|MB_OK "$(MsgResetShortcut)"
    ${EndIf}
  ${EndIf}
FunctionEnd

; The answers a managed install puts beside the setup: the same two files the page writes, so one reader in `create-owner.ps1` serves both. UTF-16 with a
; byte order mark, which is what the writer writes and what `FileReadUTF16LE` skips.
Function ReadClinicValues
  ${IfNot} ${FileExists} "$ClinicPasswordFile"
    ; Half a hand-off is no hand-off: an Arabic name read from a file whose password file is missing would install a clinic with no Owner and report
    ; success, which is the failure this whole step exists to prevent.
    StrCpy $ClinicNameEn ""
    StrCpy $ClinicNameAr ""
    StrCpy $ClinicCountry ""
    StrCpy $ClinicOwnerEmail ""
    StrCpy $ClinicOwnerName ""
    StrCpy $ClinicSpecialty ""
    StrCpy $ClinicPassword ""
    !insertmacro AppendResultLine "clinic: not created - $ClinicValuesFile is beside the setup and $ClinicPasswordFile is not"
    Return
  ${EndIf}
  ; #481: a file in any other encoding reads as nonsense rather than as nothing, so its mark is looked at before the first value is read. Without the mark the
  ; clinic's name stays empty, and the silent path refuses that with exit code 1 and creates nothing. UTF-8 is refused and not decoded, because this compiler
  ; has no instruction that reads it. The password file is not held to this: `create-owner.ps1` reads it itself, in either encoding.
  FileOpen $R8 "$ClinicValuesFile" r
  FileReadByte $R8 $R9
  FileReadByte $R8 $R7
  FileClose $R8
  ${If} "$R9 $R7" != "255 254"
    StrCpy $R8 "has no byte order mark"
    ${If} "$R9 $R7" == "239 187"
      StrCpy $R8 "is UTF-8"
    ${ElseIf} "$R9 $R7" == "254 255"
      StrCpy $R8 "is UTF-16 big-endian"
    ${ElseIf} $R9 == ""
      StrCpy $R8 "is empty"
    ${EndIf}
    StrCpy $ClinicNameEn ""
    DetailPrint "No clinic was created: $ClinicValuesFile $R8, and this setup reads UTF-16 little-endian with a byte order mark (FF FE)."
    !insertmacro AppendResultLine "clinic: not created - $ClinicValuesFile $R8; save it as UTF-16 little-endian with a byte order mark (FF FE) and run the setup again"
    Return
  ${EndIf}
  FileOpen $0 "$ClinicValuesFile" r
  FileReadUTF16LE $0 $ClinicNameEn
  FileReadUTF16LE $0 $ClinicNameAr
  FileReadUTF16LE $0 $ClinicCountry
  FileReadUTF16LE $0 $ClinicOwnerEmail
  FileReadUTF16LE $0 $ClinicOwnerName
  ; 079: the sixth line, a values file written by this build. A file from an older setup ends here, and the CLI's own default (dentistry) is what it gets.
  FileReadUTF16LE $0 $ClinicSpecialty
  FileClose $0
  FileOpen $0 "$ClinicPasswordFile" r
  FileReadUTF16LE $0 $ClinicPassword
  FileClose $0
  ; `FileReadUTF16LE` leaves the line's terminator on the value, and a value that still carries `$\r$\n` breaks the moment something writes it into a
  ; second file: the record step did exactly that, the terminator became a blank line, every field below it moved up one, and the setup reported the
  ; record step failed while the clinic itself was created correctly (`create-owner.ps1` trims each value, so it never noticed). The values are the
  ; values, and the trimming happens once, here, rather than in each reader.
  !insertmacro TrimTrailingNewline $ClinicNameEn
  !insertmacro TrimTrailingNewline $ClinicNameAr
  !insertmacro TrimTrailingNewline $ClinicCountry
  !insertmacro TrimTrailingNewline $ClinicOwnerEmail
  !insertmacro TrimTrailingNewline $ClinicOwnerName
  !insertmacro TrimTrailingNewline $ClinicSpecialty
  !insertmacro TrimTrailingNewline $ClinicPassword
  ${If} $ClinicCountry == ""
    StrCpy $ClinicCountry "EG"
  ${EndIf}
  ${If} $ClinicSpecialty == ""
    StrCpy $ClinicSpecialty "dentistry"
  ${EndIf}
FunctionEnd

Function CreateOwnerStep
  StrCpy $ClinicValuesFile "$TEMP\kelancare-clinic.txt"
  StrCpy $ClinicPasswordFile "$TEMP\kelancare-owner-password.txt"
  ; A clinic that already has an Owner is not asked for one again, and nothing is changed: `bootstrap.js` refuses a second Owner anyway, and a person
  ; who typed these answers would believe they had set the Owner's password. The answer comes from the database; the marker is only what the page
  ; leaves behind, and a stale one is deleted here rather than believed.
  Call AskHasOwner
  ; #743: what it answered and what the CLI said, in the result file. The answer decides whether a clinic is created, and the machine it was asked on
  ; is the only place the reason can be recovered afterwards.
  !insertmacro AppendResultLine "clinic check: $ClinicCheckLine"
  ${If} $2 == 0
    DetailPrint "A clinic with its Owner is already on this computer; nothing was created and nothing was changed."
    !insertmacro AppendResultLine "clinic: already existed - an Owner is on this computer, and nothing was changed"
    Call WriteOwnerMarker
    Return
  ${EndIf}
  ${If} $2 == 1
    Delete "${OWNER_MARKER}"
    ; #920: no active Owner, and a clinic already on this machine. That is the state `bootstrap` cannot repair - it refuses on the branch code before it
    ; reaches a user - and the only thing that can is the appoint command, which refuses in turn unless there really is no active Owner.
    ;
    ; "Already on this machine" is `$ClinicEnvAtStart`, read in `.onInit`, and not `${CLINIC_ENV}` read here: by this point the host install has written that
    ; file itself, so the test was true on every run - a first install took this branch, `appoint-owner` refused with "this installation holds no clinic", and
    ; no clinic was ever created. The database's "no active Owner" cannot tell a clinic with no Owner from no clinic at all, which is why the disk fact is
    ; needed beside it.
    ${If} $ClinicEnvAtStart == "1"
      StrCpy $ClinicAppointOnly "1"
      DetailPrint "This computer already runs a clinic, and its database answers that it has no active Owner: this run appoints one instead of creating the clinic again."
      !insertmacro AppendResultLine "clinic: the clinic is already here and has no active Owner - appointing one instead of creating a clinic"
    ${EndIf}
  ${EndIf}
  ; #920: a clinic that is here and has no active Owner is the case the appoint page offers to repair, so there is no "run the setup again" branch
  ; any more: that branch was a loop - the same state, the same page, the same refusal - and the page that fills it in is above it now.
  ${If} ${Silent}
    ; 079: the answers come from a file when the setup carries one, and from the environment when it does not. One hand-off shape rather than two: these
    ; are the two files the page writes, in the format `create-owner.ps1` already reads, and a managed install can put them beside the setup instead of
    ; teaching a deployment tool about five environment variables.
    ;
    ; This is a design choice and it is not a fix for a measured defect. Nothing has measured whether the environment path carries a non-ASCII value - the
    ; reading of the NSIS source says it should (`ReadEnvStr` calls `ExpandEnvironmentStrings`, the W variant in a Unicode build), and the one observation
    ; that said otherwise came from a database read that could not see the row (#437). #439 is the run that settles it. Until then the two paths are not
    ; proven equal, and this one is the one that is proved.
    ${If} ${FileExists} "$EXEDIR\kelancare-clinic.txt"
      StrCpy $ClinicValuesFile "$EXEDIR\kelancare-clinic.txt"
      StrCpy $ClinicPasswordFile "$EXEDIR\kelancare-owner-password.txt"
      Call ReadClinicValues
    ${Else}
      ReadEnvStr $ClinicNameEn "KELANCARE_CLINIC_NAME"
      ReadEnvStr $ClinicNameAr "KELANCARE_CLINIC_NAME_AR"
      ReadEnvStr $ClinicCountry "KELANCARE_CLINIC_COUNTRY"
      ReadEnvStr $ClinicSpecialty "KELANCARE_CLINIC_SPECIALTY"
      ReadEnvStr $ClinicOwnerEmail "KELANCARE_OWNER_EMAIL"
      ReadEnvStr $ClinicOwnerName "KELANCARE_OWNER_NAME"
      ReadEnvStr $ClinicPassword "KELANCARE_OWNER_PASSWORD"
      ; 079: whether this path carries an Arabic name is unverified (#439), so an empty one is said out loud rather than assumed to mean the clinic has none
      ; - the setup cannot tell "none was given" from "one was lost", and a support reader is the only one who can. Not a refusal: a clinic with no Arabic
      ; name is a legitimate state, and a silent install that refuses would break tooling that has none to give.
      ${If} $ClinicNameAr == ""
        DetailPrint "No Arabic name: the environment cannot carry one in this setup. Put kelancare-clinic.txt and kelancare-owner-password.txt beside the setup to hand over the clinic's answers."
        !insertmacro AppendResultLine "clinic: no Arabic name - this build's environment cannot carry one; put kelancare-clinic.txt and kelancare-owner-password.txt beside the setup to hand the answers over in a file"
      ${EndIf}
      Call WriteClinicValues
    ${EndIf}
    ; What the silent path is holding, in lengths, before anything is created: a value that never arrived and a value that arrived and was lost look
    ; identical from the outside, and this line says which. Lengths, not values - the result file is read by whoever is watching the install.
    StrLen $R9 $ClinicNameEn
    StrLen $R8 $ClinicNameAr
    !insertmacro AppendResultLine "clinic: the answers this setup read are a name of $R9 characters and an arabic name of $R8 characters"
    ${If} $ClinicNameEn == ""
    ${OrIf} $ClinicOwnerEmail == ""
    ${OrIf} $ClinicPassword == ""
      DetailPrint "No clinic was created: this setup ran silently and was given no clinic name, no Owner e-mail and no password."
      !insertmacro AppendResultLine "clinic: not created - a silent install was given no answers, in the environment or in a file beside the setup"
      ; A setup that installs a clinic nobody can sign in to has not succeeded, and must not tell whatever is watching it that it did.
      SetErrorLevel 1
      Return
    ${EndIf}
  ${EndIf}

  ; #920: an appointment needs an address and a password, and nothing else - the clinic's name is a fact about a clinic that is already here, so the
  ; page that offers the repair never asks for one and this check must not demand it.
  ${If} $ClinicAppointOnly == "1"
  ${AndIf} $ClinicOwnerEmail != ""
  ${AndIf} $ClinicPassword != ""
    ; Nothing to refuse: the two answers an appointment needs are here.
  ${ElseIf} $ClinicNameEn == ""
  ${OrIf} $ClinicOwnerEmail == ""
  ${OrIf} $ClinicPassword == ""
    DetailPrint "No clinic was created: the setup did not receive the clinic's name, the Owner's e-mail and password."
    !insertmacro AppendResultLine "clinic: not created - the setup received no answers"
    SetErrorLevel 1
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "$(MsgNoClinicAnswers)"
    ${EndIf}
    Return
  ${EndIf}

  DetailPrint "Creating the clinic and its Owner..."
  ; The answer is read, not just the exit code: the reason a clinic was not created is the only useful thing this step can leave behind, and under
  ; `/S` the child's output goes nowhere a person will look. `$7` is that output and nothing else uses it.
  ; #920: the one difference between creating a clinic and appointing an Owner on one that is here. Built as an argument rather than a second call, so the
  ; exit codes and the failure sentences below stay one path.
  StrCpy $ClinicAppointArgument ""
  ${If} $ClinicAppointOnly == "1"
    StrCpy $ClinicAppointArgument " -AppointOwner"
  ${EndIf}
  nsExec::ExecToStack /TIMEOUT=300000 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\create-owner.ps1" -ValuesFile "$ClinicValuesFile" -PasswordFile "$ClinicPasswordFile" -ReportFile "$TEMP\kelancare-bootstrap-result.json" -NodeExe "$ClinicHost\node\node.exe" -BootstrapScript "$ClinicHost\app\dist\cli\bootstrap.js" -EnvFile "C:\ProgramData\Kelancare\Configuration\.env" -WorkDir "$ClinicHost\app"$ClinicAppointArgument'
  Pop $0
  Pop $7
  Delete "$ClinicValuesFile"
  Delete "$ClinicPasswordFile"
  ${If} $0 == 0
    ${If} $ClinicAppointOnly == "1"
      DetailPrint "An Owner was appointed on the clinic this computer already had. They sign in as $ClinicOwnerEmail."
      !insertmacro AppendResultLine "clinic: an Owner was appointed on the clinic that was already here, for $ClinicOwnerEmail"
    ${Else}
      DetailPrint "The clinic was created. Its Owner signs in as $ClinicOwnerEmail."
      !insertmacro AppendResultLine "clinic: created for $ClinicOwnerEmail"
    ${EndIf}
    ; #527: the price list is seeded by the same step, and a seeding failure deliberately does not fail the install - so this is the one path where
    ; the clinic exists and something still went wrong. `create-owner.ps1` leaves the one line in a file of its own because under `/S` nobody sees a
    ; console, and `$7` (its whole output) is the wrong thing to copy here: it also carries the configuration diagnostics.
    StrCpy $8 ""
    ${If} ${FileExists} "$TEMP\kelancare-price-list.txt"
      FileOpen $9 "$TEMP\kelancare-price-list.txt" r
      FileReadUTF16LE $9 $8
      FileClose $9
      Delete "$TEMP\kelancare-price-list.txt"
    ${EndIf}
    ${If} $8 != ""
      DetailPrint "$8"
      !insertmacro AppendResultLine "$8"
    ${EndIf}
    Call WriteOwnerMarker
    Call WriteRecoveryCode
  ${ElseIf} $0 == 2
    DetailPrint "A clinic and its Owner already exist on this computer; nothing was created."
    !insertmacro AppendResultLine "clinic: already existed"
    Call WriteOwnerMarker
    ; The recovery code and the tool are not the clinic: an installation made before this feature has neither, and this run is its chance to get them
    ; without being reinstalled. The code step keeps a code that is already there.
    Call WriteRecoveryCode
  ${ElseIf} $0 == "timeout"
    DetailPrint "The clinic was not created: creating it did not finish within five minutes."
    ; A hang is a failure with a name, not silence: the job's own wait is ninety minutes, and a step that says nothing for ninety minutes is the same
    ; step as one that failed with no reason.
    !insertmacro AppendResultLine "clinic: not created - creating it did not finish within five minutes"
    !insertmacro AppendResultLine "$7"
    ; #944: and the setup exits non-zero. A machine that ends this run with no clinic is not an installed clinic, and an exit 0 here is what let a run that
    ; created nothing report success and fail three steps later, in checks that had nothing to do with the cause.
    SetErrorLevel 1
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "$(MsgClinicTimedOut)"
    ${EndIf}
  ${ElseIf} $0 == 3
    DetailPrint "The clinic was not created: the setup could not find the clinic's runtime or the file that creates it."
    !insertmacro AppendResultLine "clinic: not created - the runtime or create-owner.ps1 was missing"
    SetErrorLevel 1
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "$(MsgClinicFilesMissing)"
    ${EndIf}
  ${Else}
    DetailPrint "The clinic was not created: create-owner.ps1 exited $0."
    ; What it said, in the file that reports the failure. A result file that says "refused, see the log" sends a clinic to a file it cannot read; the
    ; reason belongs where the failure is, and create-owner.ps1 already prints the one sentence that matters.
    !insertmacro AppendResultLine "clinic: not created - create-owner.ps1 exited $0, and it said:"
    !insertmacro AppendResultLine "$7"
    ; #944: the reason is in the result file, and the exit code says there is a reason. Without it a refusal - the appointment that found no clinic, for one
    ; - ended with the setup reporting success.
    SetErrorLevel 1
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "$(MsgClinicNotCreated)"
    ${EndIf}
  ${EndIf}
FunctionEnd

!endif

; Ask SCM to stop the service, then confirm it is stopped before the caller can remove or replace anything.
; sc.exe returns before StopPending ends. WinSW can otherwise report success at deregistering a service it still sees running.
; A missing service is fine (fresh install or an older version). A service we cannot verify is not safe to touch.
!macro StopClinicService SERVICE LABEL
  DetailPrint "Stopping ${LABEL} (${SERVICE})..."
  nsExec::ExecToLog 'sc.exe stop "${SERVICE}"'
  Pop $0
  nsExec::ExecToStack /TIMEOUT=90000 'powershell.exe -NoProfile -NonInteractive -Command "$$ErrorActionPreference = $\'Stop$\'; $$s = Get-Service | Where-Object ServiceName -eq $\'${SERVICE}$\'; if ($$null -eq $$s) { Write-Output $\'absent$\'; exit 0 }; try { $$s.WaitForStatus($\'Stopped$\', [TimeSpan]::FromSeconds(60)); Write-Output $\'Stopped$\'; exit 0 } catch { $$s.Refresh(); Write-Output ($\'last state: $\' + $$s.Status + $\'; $\' + $$_.Exception.Message); exit 1 }"'
  Pop $0
  Pop $2
  DetailPrint "${SERVICE}: stop check exited $0 - $2"
  ${If} $UninstallResultOpen == "1"
    FileWrite $9 "${SERVICE}: stop check exited $0 - $2$\r$\n"
    FileSeek $9 0 END
  ${EndIf}
  ${If} $0 != "0"
    !ifmacrodef AppendResultLine
      !insertmacro AppendResultLine "${SERVICE}: stop check exited $0 - $2"
    !endif
    ${IfNot} ${Silent}
      StrCpy $R8 "${SERVICE}"
      MessageBox MB_ICONSTOP|MB_OK "$(MsgServiceStopFailed)"
    ${EndIf}
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend

!macro customInstall
  ; The folder this setup is installing into, read from `$INSTDIR` - which the directory page has already set. Everything below names it through
  ; `$ClinicRoot`/`$ClinicHost`, so without this the whole install works on empty strings: the Owner step looks for its runtime at `\node\node.exe`
  ; and reports "the runtime or create-owner.ps1 was missing" on a payload that is there.
  !insertmacro ResolveClinicPaths
  ; The result file starts here, before anything can fail, and every step appends to it. Under `/S` none of the lines this macro prints is visible -
  ; `DetailPrint` is suppressed in silent mode and `nsExec`'s log goes to a detail view nobody sees - so this file is the only account a silent install
  ; leaves. It is what the Windows lane reads when an install leaves no clinic, and what a clinic's support will ask for after a setup that did not work.
  FileOpen $6 "$TEMP\kelancare-setup-result.txt" w
  ; The setup's result file is `$6`. `$9` belongs to the uninstall, and this says so before any macro that can be expanded in either place runs.
  StrCpy $UninstallResultOpen 0
  ; **UTF-16, with the mark written by hand.** `FileWrite` converts to the system code page, so the file that exists to explain a failure could not spell the
  ; path it failed on: a clinic installed into `D:\Programing\عيادة النصر\KelanCare` read back as `D:\Programing\????? ?????\KelanCare`. The same reason
  ; the install root and the clinic's answers travel in UTF-16 files.
  FileWriteByte $6 0xFF
  FileWriteByte $6 0xFE
  FileWriteUTF16LE $6 "KelanCare setup$\r$\n"
  FileWriteUTF16LE $6 "clinic: ${CLINIC_ADDRESS}$\r$\n"
  FileWriteUTF16LE $6 "payload: $INSTDIR\resources\payload$\r$\n"
  FileSeek $6 0 END
  ; #743: what the wizard decided, and why. The pages run before this file exists, so the two facts are set there (or, on a silent install, read here)
  ; and written down now: "the setup asked for the clinic again" is answerable from this file or it is not answerable at all, because the person who
  ; saw it is looking at a machine and not at a log.
  ; T029 (079 WP-06): what this machine is, and the whole of the branch. A silent install has no page, so it takes the same two answers from the
  ; environment; an interactive install was asked on the join page; anything else is the host, which is the path this setup took before that page
  ; existed. `$ClinicIsWorkstation` is empty unless one of those two set it, so a host install cannot reach the block below.
  ${If} ${Silent}
    ReadEnvStr $ClinicJoinAddress "KELANCARE_JOIN_ADDRESS"
    ReadEnvStr $ClinicJoinCode "KELANCARE_JOIN_CODE"
    ; Half a join is not a join. A run that names an address and no code asked to join a clinic and cannot, and the two ways of carrying on are both
    ; wrong: installing it as a host is a machine in a room that thinks it is the clinic, and joining with no code fails at the last step with the
    ; program already copied. It is refused here, by name, the way the backup answers are (#1119), and the same for a code with no address.
    ${If} $ClinicJoinAddress != ""
    ${AndIf} $ClinicJoinCode == ""
      !insertmacro AppendResultLine "mode: refused - KELANCARE_JOIN_ADDRESS was given with no KELANCARE_JOIN_CODE, so this machine was not installed at all; set both to join a clinic, or neither to install the computer that holds it"
      DetailPrint "This silent install was given KELANCARE_JOIN_ADDRESS and no KELANCARE_JOIN_CODE. A machine joining a clinic needs both: the address it reaches the host at, and the pairing code its Owner reads off the host's devices page."
      SetErrorLevel 14
      Quit
    ${EndIf}
    ${If} $ClinicJoinCode != ""
    ${AndIf} $ClinicJoinAddress == ""
      !insertmacro AppendResultLine "mode: refused - KELANCARE_JOIN_CODE was given with no KELANCARE_JOIN_ADDRESS, so this machine was not installed at all; set both to join a clinic, or neither to install the computer that holds it"
      DetailPrint "This silent install was given KELANCARE_JOIN_CODE and no KELANCARE_JOIN_ADDRESS. A machine joining a clinic needs both: the address it reaches the host at, and the pairing code its Owner reads off the host's devices page."
      SetErrorLevel 14
      Quit
    ${EndIf}
    ${If} $ClinicJoinCode != ""
      StrCpy $ClinicIsWorkstation "1"
    ${EndIf}
  ${EndIf}
  ${If} $ClinicIsWorkstation == "1"
    ; A workstation joins a clinic that is installed on another computer. Its own files are the program just copied: there is no stack, no database,
    ; no Owner and no backup disk on this machine, so the three steps below are not run at all and the install ends here.
    !insertmacro AppendResultLine "mode: workstation - joining the clinic at $ClinicJoinAddress"
    DetailPrint "Joining the clinic at $ClinicJoinAddress. This computer keeps no database of its own."
    ; The code travels in a file rather than on the command line: a command line is readable by every process on the machine, and this value is a
    ; door key for ten minutes. UTF-16 with the mark written by hand, like the install folder and the clinic's own answers.
    FileOpen $8 "$TEMP\kelancare-join-code.txt" w
    FileWriteByte $8 0xFF
    FileWriteByte $8 0xFE
    FileWriteUTF16LE $8 "$ClinicJoinCode"
    FileClose $8
    nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\join-host.ps1" -Address "$ClinicJoinAddress" -CodeFile "$TEMP\kelancare-join-code.txt" -DataRoot "C:\ProgramData\Kelancare" -TrustRootScript "$INSTDIR\resources\trust-root.ps1"'
    Pop $0
    Delete "$TEMP\kelancare-join-code.txt"
    !insertmacro AppendResultLine "join-host.ps1 exit: $0"
    ${If} $0 == 0
      DetailPrint "This computer joined the clinic at $ClinicJoinAddress."
      ; The setup's own exit code, said rather than inherited. This branch `Quit`s immediately after an `nsExec` call, and the value NSIS is holding
      ; at that moment is whatever the last child left there - the Windows lane measured 2 on a join that had worked: record written, root trusted,
      ; and a setup that told the person it had failed. The failure branch below sets the code from the step; this one has to say zero for the same
      ; reason, or the silent path reports a failure that did not happen.
      SetErrorLevel 0
    ${Else}
      ; Named by step, because the exit code is the step and the person reading this file is the one who has to act on it.
      DetailPrint "This computer did not join: join-host.ps1 exited $0 (1 no administrator or no request, 2 the exchange refused the code, 3 the root served is not the one the code named, 4 the record could not be written or its permissions are not what the shell needs (SYSTEM, Administrators and the account that ran this setup may write it; Users must be able to read it), 5 the trust step refused)."
      SetErrorLevel $0
    ${EndIf}
    FileSeek $6 0 END
    FileClose $6
    Quit
  ${EndIf}
  !insertmacro AppendResultLine "mode: host - the computer that holds the clinic"
  Call DetectExistingInstallation
  !insertmacro AppendResultLine "installation already on this computer: $ClinicInstalledEvidence"
  ${If} $ClinicPageIsUpgrade == "1"
    !insertmacro AppendResultLine "the clinic's pages: skipped - an installation with a clinic was found, so nothing was asked and nothing was created"
  ${ElseIf} $ClinicCheckAtPages == ""
    !insertmacro AppendResultLine "the clinic's pages: the wizard ran (a silent install shows none); the Owner question is answered below"
  ${Else}
    !insertmacro AppendResultLine "the clinic's pages: the wizard ran, and the Owner question before them $ClinicCheckAtPages"
  ${EndIf}

  ; The name changed from `Kelan Care` to `KelanCare`, so this setup installs into a different folder from the one an earlier build used.
  ; Removing the old folder here, before anything is written, is what stops a machine carrying two copies of the same product - the second one being
  ; the app the clinic thought it had replaced.
  !insertmacro RemoveOldInstallFolder "setup"

  DetailPrint "Installing the clinic: the database, the services and the gateway on ${CLINIC_ADDRESS}."
  DetailPrint "This takes a few minutes. Leave the setup running until it says it has finished."
  DetailPrint "Step 1 of 3: the clinic's services..."
  ; The folder travels in a file, not on this command line: a path with an Arabic segment arrived through the console's code page as
  ; `D:\Programing\????? ?????\KelanCare`, and the install failed at step 4 because that directory does not exist. UTF-16, like the clinic's own
  ; answers, and for the same reason.
  FileOpen $8 "$TEMP\kelancare-install-root.txt" w
  ; The byte order mark is written by hand, because FileWriteUTF16LE converts and writes the characters but writes no mark of its own - and the reader
  ; at the other end sniffs for one. Without it the file is taken for UTF-8, the path comes back with a NUL between every letter, and it is not empty:
  ; every check passes and every directory built from it does not exist.
  FileWriteByte $8 0xFF
  FileWriteByte $8 0xFE
  FileWriteUTF16LE $8 "$INSTDIR"
  FileClose $8
  ; #749: the backup answers, and the two files they travel in. The page wrote them when it ran; a silent install takes the same three answers from
  ; the environment, and the files are written here for both paths so the command below has one shape. Empty is a legitimate answer - the service is
  ; installed and makes no backups until a destination and a key exist - and the result file says which it was.
  ${If} ${Silent}
  ${AndIf} $BackupTarget == ""
    ReadEnvStr $BackupTarget "KELANCARE_BACKUP_TARGET"
  ${EndIf}
  ${If} ${Silent}
  ${AndIf} $BackupKeyDir == ""
    ReadEnvStr $BackupKeyDir "KELANCARE_BACKUP_KEY_DIR"
  ${EndIf}
  ${If} ${Silent}
  ${AndIf} $BackupTarget != ""
  ${AndIf} $BackupSameDevice != ${BST_CHECKED}
    ReadEnvStr $0 "KELANCARE_BACKUP_SAME_DEVICE"
    ${If} $0 == "1"
      StrCpy $BackupSameDevice ${BST_CHECKED}
    ${EndIf}
  ${EndIf}
  ; #1119: an unattended install has nobody to read the clinic's screen, so it must not leave a machine that cannot take an update and cannot be warned.
  ; A key media with no destination gets the page's own default - a folder on this machine, which is what a clinic with one disk has - and the same-disk
  ; acceptance the page would have asked for, because the operator who supplied the key has answered the question the page asks. A silent run with no key
  ; media, on an installation that has no destination either, is refused here by name: the alternative is a machine whose first update refuses, which reads
  ; as a broken product and is discovered weeks later. The interactive page keeps "leave both empty" (`backup-page.nsh`): the owner chose a default that can
  ; be changed during setup, and a clinic that cannot spare a disk is a real clinic - the clinic's screen states the consequence instead.
  ${If} ${Silent}
    ${If} $BackupKeyDir != ""
    ${AndIf} $BackupTarget == ""
      StrCpy $BackupTarget "C:\ProgramData\Kelancare\Backups"
      StrCpy $BackupSameDevice ${BST_CHECKED}
      !insertmacro AppendResultLine "backups: no destination was given, so the default C:\ProgramData\Kelancare\Backups was used, and the same-disk acceptance was applied by this silent install because KELANCARE_BACKUP_KEY_DIR was supplied and there was no page to ask on"
    ${ElseIf} $BackupKeyDir == ""
      ; An upgrade of a machine that already has a destination keeps it, and is not refused: the answer it needs is already in its `.env`.
      StrCpy $0 "BACKUP_TARGET_DIR"
      Call ReadBackupEnvValue
      ${If} $BackupEnvValue == ""
        !insertmacro AppendResultLine "backups: refused - a silent install needs KELANCARE_BACKUP_KEY_DIR, a folder on media that is not the clinic's own disk, and KELANCARE_BACKUP_TARGET, the backup folder (default C:\ProgramData\Kelancare\Backups); add KELANCARE_BACKUP_SAME_DEVICE=1 only when that folder is on the clinic data's disk"
        DetailPrint "This silent install has no backup answers, and this machine has no backup destination. Set KELANCARE_BACKUP_KEY_DIR to a folder on separate media (not the clinic's own disk) and KELANCARE_BACKUP_TARGET to the backup folder - or KELANCARE_BACKUP_SAME_DEVICE=1 with a destination on the clinic data's disk. An installation with no backup cannot take an update."
        SetErrorLevel 13
        Quit
      ${EndIf}
    ${EndIf}
  ${EndIf}
  StrCpy $BackupArguments ""
  ${If} $BackupTarget != ""
    Delete "$TEMP\kelancare-backup-target.txt"
    FileOpen $8 "$TEMP\kelancare-backup-target.txt" w
    FileWriteByte $8 0xFF
    FileWriteByte $8 0xFE
    FileWriteUTF16LE $8 "$BackupTarget"
    FileClose $8
    StrCpy $BackupArguments "$BackupArguments -BackupTargetFile $\"$TEMP\kelancare-backup-target.txt$\""
    !insertmacro AppendResultLine "backups: destination $BackupTarget"
  ${Else}
    ; #916: with no destination at all this is the line that says so; the clinic's own screen (Clinic Data -> Backup service) shows destination_none
    ; and sets one later, which is where the person who needs it will look.
    !insertmacro AppendResultLine "backups: no new destination was given - any destination this installation already has is kept, and with none the clinic's screen says so and one can be set there"
  ${EndIf}
  ${If} $BackupKeyDir != ""
    Delete "$TEMP\kelancare-backup-key.txt"
    FileOpen $8 "$TEMP\kelancare-backup-key.txt" w
    FileWriteByte $8 0xFF
    FileWriteByte $8 0xFE
    FileWriteUTF16LE $8 "$BackupKeyDir"
    FileClose $8
    StrCpy $BackupArguments "$BackupArguments -BackupKeyDirFile $\"$TEMP\kelancare-backup-key.txt$\""
    !insertmacro AppendResultLine "backups: key media $BackupKeyDir"
  ${EndIf}
  ${If} $BackupSameDevice == ${BST_CHECKED}
    StrCpy $BackupArguments "$BackupArguments -BackupTargetSameDevice"
    ; #1119: who accepted the same-disk copy is part of the record. A silent run has no page, so the line says the setup applied the acceptance and
    ; on what basis; the page's own sentence stays for the run where a person did tick the box.
    ${If} ${Silent}
      !insertmacro AppendResultLine "backups: the destination is on the clinic data's own disk, and this silent install applied that acceptance - no page was shown, and KELANCARE_BACKUP_KEY_DIR or KELANCARE_BACKUP_SAME_DEVICE=1 is what made it answerable"
    ${Else}
      !insertmacro AppendResultLine "backups: the destination is on the clinic data's own disk, and that was accepted on the page"
    ${EndIf}
  ${EndIf}
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\payload\install-host.ps1" -PayloadRoot "$INSTDIR\resources\payload" -ClinicAddress "${CLINIC_ADDRESS}" -InstallRootFile "$TEMP\kelancare-install-root.txt"$SchemaArguments$StartArguments$BackupArguments'
  Pop $0
  ; Kept, because the steps below pop into $0 again and the payload is removed on the strength of this answer.
  StrCpy $1 $0
  ${If} $0 == 0
    DetailPrint "The clinic's services are installed and answering on ${CLINIC_ADDRESS}."
  ${ElseIf} $0 == 10
    DetailPrint "The setup is incomplete: install-host.ps1 exited 10, its own check of the files it carries."
    ; Silent (the CI lane installs this way) must never block on a box nobody is there to dismiss.
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "$(MsgPayloadDamaged)"
    ${EndIf}
  ${ElseIf} $0 == 11
    ; #749: the clinic is up and its backup service is not. Its own sentence, because "step 11 of nine" would be nonsense and "the clinic did not
    ; start" would be false.
    DetailPrint "The backup service did not install: install-host.ps1 exited 11."
    !insertmacro AppendResultLine "backup service: not installed - install-host.ps1 exited 11"
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "$(MsgBackupServiceFailed)"
    ${EndIf}
  ${ElseIf} $0 == 12
    DetailPrint "The clinic's backup key could not be created: install-host.ps1 exited 12."
    !insertmacro AppendResultLine "backup key: not created - install-host.ps1 exited 12"
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "$(MsgBackupKeyFailed)"
    ${EndIf}
  ${ElseIf} $0 == 15
    ; 079: the clinic is up and is still running the settings it had before this installation finished, so it cannot pair a second computer and
    ; does not know that its backup service is installed. Its own sentence, because the clinic is neither missing nor damaged: it is a host that
    ; cannot do the two things a host is for. The setup stops rather than finishing on a machine that looks ready.
    DetailPrint "The clinic did not load this installation's settings: install-host.ps1 exited 15."
    !insertmacro AppendResultLine "clinic settings: not loaded - install-host.ps1 exited 15"
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "$(MsgClinicStale)"
    ${EndIf}
  ; #916/#1119: the payload's own codes stop at 12. Exit 13 belongs to the setup and is set before this point - a silent run with no backup answers is
  ; refused by name above - so a 13 read here is never install-host.ps1's. A run that does install without a destination says so in the result file and
  ; on the clinic's own screen, and the branch that once stopped the wizard for it is gone with the message it showed.
  ${ElseIf} $0 == "error"
    DetailPrint "The installation could not be started at all: nsExec could not run PowerShell."
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "$(MsgInstallerBlocked)"
    ${EndIf}
  ${Else}
    DetailPrint "The clinic did not start: install-host.ps1 exited $0, which is the step of nine it stopped at."
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "$(MsgStoppedAtStep)"
    ${EndIf}
  ${EndIf}

  ; The builder can otherwise leave the outer setup with exit 0 even after this stage failed.
  ; Keep the real child status and stop before the rest of the install can replace it.
  ${If} $1 != 0
    !insertmacro AppendResultLine "install-host.ps1 exit: $1"
    FileClose $6
    ${If} $1 == "error"
      SetErrorLevel 1
    ${Else}
      SetErrorLevel $1
    ${EndIf}
    Quit
  ${EndIf}

  ; Only when the clinic came up: `bootstrap.js` needs the API that step 1 started.
  ${If} $1 == 0
    DetailPrint "Step 2 of 3: the clinic and its Owner..."
    Call CreateOwnerStep
  ${Else}
    DetailPrint "Step 2 of 3 skipped: there is no clinic to create an Owner for."
    !insertmacro AppendResultLine "clinic: not created - the services did not come up"
  ${EndIf}

  DetailPrint "Step 3 of 3: trusting the clinic's certificate..."
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\trust-root.ps1"'
  Pop $0
  DetailPrint "trust-root.ps1 exited $0 (0 = trusted, 1 = could not read or add, 2 = not a certificate; the app will offer the button)"

  ; 079: and the clinic itself is asked the two questions its screens ask - can it hand a second computer a root to trust, and does it know that
  ; its backup service is installed. **The position is the point.** It runs after the Owner exists (the check signs in as them) and after the trust
  ; step (it signs in over the clinic's own https address), and it runs before this setup says anything about being installed. A host install that
  ; wrote every file and started every service, and that cannot do either of these two things, is the half-ready clinic this step refuses to finish on.
  ; The guard is not decoration: the two answers this step needs live in the page's own variables (`$ClinicOwnerEmail`, `$ClinicPasswordFile`), and
  ; `clinic-page.nsh` declares those under `!ifndef BUILD_UNINSTALLER`. This function is compiled in both passes, so without the guard the uninstaller's
  ; compile reads a variable nothing declared - `warning 6000`, and electron-builder's compile treats a warning as an error.
  !ifndef BUILD_UNINSTALLER
  Call AssertClinicReady
  !endif

  !insertmacro AppendResultLine "install-host.ps1 exit: $1"
  !insertmacro AppendResultLine "trust-root.ps1 exit: $0"

  ; 079 (#409): the version record, at the end of a successful install and not in the middle of one. The update gate reads one fact about this
  ; machine - what it is at - and this setup is the only thing that knows it. It used to be written by `native-stack.ps1`, gated on the shell's
  ; `resources\app\package.json` being there; electron-builder packs the shell into `resources\app.asar`, so that directory never existed, the write
  ; was skipped with a line in the log, the install reported success, and on every real installation the gate found no version and refused every
  ; update. A failed install leaves the previous record rather than claiming a version that is half-installed.
  ${If} $1 == 0
    ; 079 (#434): the four answers this setup was given go into the record before the temporary files that hold them are deleted. They used to exist
    ; only in `%TEMP%` and in the head of the person who typed them, so a value that came out wrong had nothing on the machine to repair it from. Not
    ; the password: a credential is not a record of what the clinic is, and it is not written here.
    ;
    ; UTF-16 with a byte order mark, from the same writer shape `clinic-page.nsh` uses and for the same reason: `FileWrite` converts to the system code
    ; page and a name outside it becomes one `?` per character. A setup that created no clinic passes no file, and the record keeps the shape it had.
    StrCpy $R7 "$TEMP\kelancare-record.txt"
    Delete "$R7"
    ${If} $ClinicNameEn != ""
      FileOpen $R8 "$R7" w
      FileWriteByte $R8 0xFF
      FileWriteByte $R8 0xFE
      FileWriteUTF16LE $R8 "$ClinicNameEn$\r$\n"
      FileWriteUTF16LE $R8 "$ClinicNameAr$\r$\n"
      FileWriteUTF16LE $R8 "$ClinicCountry$\r$\n"
      FileWriteUTF16LE $R8 "$ClinicOwnerEmail$\r$\n"
      FileClose $R8
      ; `ExecToStack`, not `ExecToLog`: when this step fails, the reason it failed is the only thing that can fix it, and `ExecToLog` writes to a detail
      ; view that a silent install never shows. The output goes into the result file below, which is the file a clinic is asked to send.
      nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\payload\deploy\windows\setup\write-installation-record.ps1" -Version "${VERSION}" -ClinicValuesFile "$R7"'
      Delete "$R7"
    ${Else}
      nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\payload\deploy\windows\setup\write-installation-record.ps1" -Version "${VERSION}"'
    ${EndIf}
    Pop $R0
    Pop $R1
    !insertmacro AppendResultLine "installation record: exit $R0 (0 = written, version ${VERSION})"
    ${If} $R0 != 0
      ; What the script said, in the file that gets sent to support. Without this the result file says "exit 1" and nobody - not the clinic, not us - can
      ; tell a missing values file from a value that came out wrong.
      !insertmacro AppendResultLine "installation record: the script said: $R1"
      ; 079 (#434): said out loud, not only written to a log. A record step that fails does not fail the install - the clinic is installed and working
      ; at this point, and killing it over a missing convenience record would be worse - so without this the operator sees a green wizard while the
      ; values the receptionist typed are gone, which is the failure #434 exists to prevent, happening silently. Silent installs never block on a box
      ; nobody is there to dismiss; the result file carries the line either way.
      DetailPrint "The installation record was not written: write-installation-record.ps1 exited $R0. The update gate will refuse every update until it exists."
      ${IfNot} ${Silent}
        MessageBox MB_ICONEXCLAMATION|MB_OK "$(MsgRecordNotWritten)"
      ${EndIf}
    ${EndIf}
  ${Else}
    !insertmacro AppendResultLine "installation record: not written - the services did not come up, so no version is claimed"
  ${EndIf}
  DetailPrint "The result of this setup is in $TEMP\kelancare-setup-result.txt"

  ; The payload has done its job once the clinic is installed: the program and its runtime are in `C:\Program Files\KelanCare\Host\app` and
  ; `Host\node`, the app is in `Host\web` and the gateway's configuration in `Host\gateway`. A gigabyte left beside them is a gigabyte the clinic
  ; never asked to keep, and on a laptop it is the first thing anyone notices.
  ${If} $1 == 0
    RMDir /r "$INSTDIR\resources\payload"
    DetailPrint "The files the setup carried have been removed; the clinic runs from its own installation."
  ${EndIf}
  FileClose $6
!macroend

; The folders this product used before it was called `KelanCare`, and the shortcuts that pointed into them.
;
; Two earlier names exist in the world - `Kelan Care Server`, the build before this one, and `Kelan Care`, the build before that - and a machine that keeps
; either is a machine where the app the clinic was told was removed is still there, with its own copy of the payload beside it and its own set of
; services. That is what made the last uninstall untrustworthy, so each folder is removed here, before anything is written.
;
; Each one is removed only when it is recognisably ours - its own uninstaller is inside it - so nothing else on the machine can be caught by this, and
; never when it is the folder this uninstaller is running from. **Nothing under ProgramData is touched**: the clinic's database, its configuration and
; its uploads stay where they are, and the program that replaces this one finds them there.
!macro RemoveOldInstallFolder ACTION
  !insertmacro RemoveOneOldInstallFolder "$PROGRAMFILES64\Kelan Care Server" "Kelan Care Server" "Uninstall Kelan Care Server.exe" "${ACTION}"
  !insertmacro RemoveOneOldInstallFolder "$PROGRAMFILES64\Kelan Care" "Kelan Care" "Uninstall Kelan Care.exe" "${ACTION}"
!macroend

; One of those folders: stopped, then removed, then **checked**, and the setup stops if it is still there.
;
; The services of that build run out of that folder, and Windows will not delete an image that is running. `RMDir /r` says nothing about what it could
; not remove, so on exactly the machines this exists for - the ones with the previous build still running - the removal quietly failed and left two
; copies: the app the clinic was told was replaced, still there, beside the new one. The four services are stopped first, with the same call and the same
; names the uninstaller uses, and the removal is then checked rather than assumed.
;
; A stop returns before the service has stopped, and its executable stays mapped until it has, so the removal is tried again rather than once. When it
; still cannot be done the setup stops here, before it writes anything: a machine with the old copy locked is a machine where a restart is the answer,
; and installing beside it would produce the two copies this whole step exists to prevent.
; The line this step leaves, in whichever file is open: the setup's result file while installing, the uninstall's while removing. Both are the account a
; silent run leaves behind, and a step that removed a folder has to be visible in both.
!macro NoteOldFolder LINE
  !ifmacrodef AppendResultLine
    !insertmacro AppendResultLine "${LINE}"
  !else
    FileWrite $9 "${LINE}$\r$\n"
    FileSeek $9 0 END
  !endif
!macroend

!macro RemoveOneOldInstallFolder FOLDER LABEL UNINSTALLER ACTION
  ${If} "${FOLDER}" != "$INSTDIR"
  ${AndIf} ${FileExists} "${FOLDER}\${UNINSTALLER}"
    DetailPrint "Removing the folder the earlier name used: ${FOLDER}"
    !insertmacro NoteOldFolder "old folder: removing - ${FOLDER}"
    ; #749: the backup service too. Its executable is `Host\bin\clinic-recovery.exe`, and a service still running out of a folder being removed
    ; leaves that folder behind - which is exactly what the uninstall lane caught after the service was added to the installation.
    !insertmacro StopClinicService "clinic-recovery" "the backups"
    !insertmacro StopClinicService "clinic-gateway" "the gateway"
    !insertmacro StopClinicService "clinic-worker" "the background work"
    !insertmacro StopClinicService "clinic-api" "the clinic's API"
    !insertmacro StopClinicService "kelancare-postgres" "the database"
    Delete "$SMPROGRAMS\${LABEL}.lnk"
    Delete "$DESKTOP\${LABEL}.lnk"
    StrCpy $OldFolderTry 0
    ${Do}
      RMDir /r "${FOLDER}"
      ${IfNot} ${FileExists} "${FOLDER}\*.*"
        ${ExitDo}
      ${EndIf}
      IntOp $OldFolderTry $OldFolderTry + 1
      ${If} $OldFolderTry >= 6
        DetailPrint "The folder the earlier name used could not be removed: ${FOLDER}"
        !insertmacro NoteOldFolder "old folder: not removed - ${FOLDER}"
        !insertmacro NoteOldFolder "old folder: the setup stopped rather than install a second copy beside it"
        ; The sentence the person reads when this goes wrong, and it has to name the thing they are running: this macro is expanded by the setup and by the
        ; uninstall, and "run this setup again" during an uninstall sends them to the wrong file.
        ${IfNot} ${Silent}
          !if "${ACTION}" == "uninstall"
            StrCpy $R8 "${FOLDER}"
            MessageBox MB_ICONSTOP|MB_OK "$(MsgOldCopyUninstall)"
          !else
            StrCpy $R8 "${FOLDER}"
            MessageBox MB_ICONSTOP|MB_OK "$(MsgOldCopySetup)"
          !endif
        ${EndIf}
        SetErrorLevel 2
        Quit
      ${EndIf}
      Sleep 5000
    ${Loop}
    !insertmacro NoteOldFolder "old folder: removed - ${FOLDER}"
    DetailPrint "Removed: ${FOLDER}"
  ${EndIf}
!macroend


; The registration itself, removed when nothing is coming to replace it - a plain uninstall.
;
; Each is a WinSW service, so its own executable deregisters it (`uninstall`), and `sc.exe delete` is the fallback for a machine whose `bin` folder is
; already gone: the registration is the thing that must not outlive the product, whatever happened to the file.
!macro RemoveClinicService SERVICE LABEL
  ${If} ${FileExists} "$ClinicHost\bin\${SERVICE}.exe"
    nsExec::ExecToStack '"$ClinicHost\bin\${SERVICE}.exe" uninstall'
    Pop $0
    Pop $2
    DetailPrint "${SERVICE}: its own uninstall exited $0"
    FileWrite $9 "${SERVICE}: uninstall exited $0 - $2$\r$\n"
  ${Else}
    nsExec::ExecToStack 'sc.exe delete "${SERVICE}"'
    Pop $0
    Pop $2
    DetailPrint "${SERVICE}: no service program left to ask; sc.exe delete exited $0"
    FileWrite $9 "${SERVICE}: sc.exe delete exited $0 - $2$\r$\n"
  ${EndIf}
  FileSeek $9 0 END
!macroend


; 079 (#153, #356, #591): the uninstaller asks about the clinic's data, once, and **keep is the default**.
;
; He uninstalled it and nothing asked him anything: the files stayed and the uninstaller said nothing about them. So the question exists, and it is built so
; that a person cannot delete a clinic by clicking through: the box starts unticked, and the word has to be typed as well. The destructive answer names what
; is lost in the words of what a person loses - patients, visits, invoices, the documents they uploaded - not "the data directory".
;
; `customUnWelcomePage` is the hook electron-builder's uninstaller offers in place of its welcome page, and this is where the question goes: before anything
; is stopped or removed. A silent uninstall never sees a page, so it keeps, and says so in the result file.
;
; **#591: the box was disabled, and the thing that enabled it was invisible.** The word field was created with `EnableWindow ... 0` and only the checkbox
; turned it on - and the checkbox was laid out at `46u`, inside the rectangle of the paragraph above it (`0 30u 100% 30u`, which ends at 60u). On his
; machine that band draws as plain text and no checkbox: the paragraph is what the eye finds, the control underneath it is what a blind click can toggle.
; So the field stayed disabled, a disabled edit box takes no typing at all - which is exactly what he reported - and the one branch that deletes a clinic
; became unreachable. The field is now always enabled and the page is laid out one control to a band, top to bottom, with nothing overlapping. The guard
; itself was never the defect and is unchanged: `un.DataPageLeave` still refuses to leave unless the box is ticked *and* the word is DELETE.
!ifdef BUILD_UNINSTALLER
; Every variable here belongs to the uninstaller's pass: electron-builder includes `uninstaller.nsh`, which expands `customUnInstall`, in this pass only
; (`installer.nsi` line 130). Declared outside the `!ifdef` they would be memory the setup never uses, which this compiler reports as `warning 6001` - and
; both passes compile with `-WX`, so the setup would not build at all.
; #153/#356: whether this uninstaller was run by the installer replacing an older version (`--updated`), which is not an uninstall.
Var ClinicUpgrade
; 1 only on a plain uninstall, set in `customUnInstall` and nowhere else. The destructive steps added for #741 read this and not `$ClinicUpgrade`, so
; a copy of one of them that lands in a pass which never sets it deletes nothing rather than everything.
Var ClinicPlainUninstall
; "" = keep the clinic's data (the default), "delete" = the person asked for it on the uninstall page, and typed the word.
Var ClinicDataChoice
Var DataPageDialog
Var DataDeleteCheck
Var DataDeleteWordField
Var DataDeleteWord

; The page's header text lives in a function of its own, defined by the macro electron-builder expands rather than written where it is read: the
; custom include goes at the top of the generated script, before `!include "MUI2.nsh"`, so `MUI_HEADER_TEXT` does not exist yet at this point in the
; compile. The macro is expanded when the uninstaller's pages are inserted, which is after MUI2 - the same reason `clinic-page.nsh` does it this way.
!macro customUnWelcomePage
  Function un.DataPageHeader
    !insertmacro MUI_HEADER_TEXT "$(UnDataTitle)" "$(UnDataSubtitle)"
  FunctionEnd
  UninstPage custom un.DataPageCreate un.DataPageLeave
!macroend

Function un.DataPageCreate
  Call un.DataPageHeader
  nsDialogs::Create 1018
  Pop $DataPageDialog
  ${If} $DataPageDialog == error
    Abort
  ${EndIf}
  ; #592: the uninstaller runs in the language the setup was answered in, so this page is drawn the way that language is read. `SetRTL` has to come
  ; before the first control is created, and it mirrors the page and every control on it - which is why the coordinates below are written once, in the
  ; reading order, and not twice.
  ${If} $LANGUAGE == ${LANG_ARABIC}
    nsDialogs::SetRTL 1
  ${EndIf}

  ; #591: one band per control, and no band shared. The checkbox sits at 62u, below the paragraph that ends at 60u, and the word field at 100u, below
  ; the warning that ends at 98u. Every band ends before 140u, which is the height of the page dialog (`nsDialogs::Create 1018`).
  ${NSD_CreateLabel} 0 0 100% 26u "$(UnDataIntro)"
  Pop $0

  ${NSD_CreateLabel} 0 30u 100% 30u "$(UnDataKeeping)"
  Pop $0

  ${NSD_CreateCheckbox} 0 62u 100% 12u "$(UnDataCheckbox)"
  Pop $DataDeleteCheck

  ${NSD_CreateLabel} 0 78u 100% 20u "$(UnDataWarning)"
  Pop $0

  ; #591: created enabled. A disabled edit box cannot take the focus, cannot take a keystroke and gives no sign of why - the person types into it and
  ; nothing happens, which reads as a broken installer rather than as a guard. The guard is the tick and the word, both checked on the way out.
  ${NSD_CreateText} 0 100u 40% 13u ""
  Pop $DataDeleteWordField

  ${NSD_OnClick} $DataDeleteCheck un.DataDeleteToggled

  nsDialogs::Show
FunctionEnd

; #591: ticking the box is what makes the word meaningful, so the caret goes there - the next thing the person has to do is type. Unticking it clears
; what was typed, because a word left in a box the person has just declined to arm is a word the next reader would believe.
Function un.DataDeleteToggled
  ${NSD_GetState} $DataDeleteCheck $0
  ${If} $0 == ${BST_CHECKED}
    System::Call 'user32::SetFocus(p $DataDeleteWordField)'
  ${Else}
    ${NSD_SetText} $DataDeleteWordField ""
  ${EndIf}
FunctionEnd

Function un.DataPageLeave
  StrCpy $ClinicDataChoice ""
  ${NSD_GetState} $DataDeleteCheck $0
  ${If} $0 == ${BST_CHECKED}
    ${NSD_GetText} $DataDeleteWordField $DataDeleteWord
    ${If} $DataDeleteWord != "DELETE"
      MessageBox MB_ICONEXCLAMATION|MB_OK "$(UnDataWrongWord)"
      Abort
    ${EndIf}
    MessageBox MB_ICONEXCLAMATION|MB_YESNO|MB_DEFBUTTON2 "$(UnDataConfirm)" /SD IDNO IDYES unDataDeleteConfirmed
    Return
    unDataDeleteConfirmed:
    StrCpy $ClinicDataChoice "delete"
  ${EndIf}
FunctionEnd
!endif

!macro customUnInstall
  ; The folder this installation is in, read from the uninstaller's own `$INSTDIR` - which is the folder the uninstaller was copied into, so it is the
  ; installation and not wherever the person happened to run it from. Without this the whole uninstall works on empty strings: `RMDir /r ""` removes
  ; nothing and reports success, and the file it writes names a folder that does not exist.
  !insertmacro ResolveClinicPaths
  ; The uninstall's own account, for the same reason the setup keeps one: a silent uninstall shows nobody anything, and "it left the services
  ; running" is answered by a file rather than by a person remembering what they clicked.
  FileOpen $9 "$TEMP\kelancare-uninstall-result.txt" w
  StrCpy $UninstallResultOpen 1
  FileWrite $9 "KelanCare uninstall$\r$\n"
  FileWrite $9 "install: $INSTDIR$\r$\n"
  FileSeek $9 0 END

  ; **An upgrade is not an uninstall.** electron-builder's installer runs the previous version's uninstaller with `/S /KEEP_APP_DATA --updated _?=<dir>` and
  ; then installs over it, so everything destructive below has to be able to tell the two apart - the rotation step in the Windows lane failed precisely
  ; because it could not, wiping the database binaries and the runtime the new install then had to rebuild. `GetParameters` and a nine-character scan,
  ; for the same reason the installer's own `/VALIDATEANSWERS` check is hand-written: the compiler that builds this is NSIS 3.0.4.1, whose StrFunc has no
  ; `${Using:}` form.
  StrCpy $ClinicUpgrade ""
  ${GetParameters} $R9
  StrCpy $R6 0
  StrLen $R7 $R9
  ${Do}
    ${If} $R6 >= $R7
      ${ExitDo}
    ${EndIf}
    StrCpy $R5 "$R9" 9 $R6
    ${If} $R5 == "--updated"
      StrCpy $ClinicUpgrade "1"
      ${ExitDo}
    ${EndIf}
    IntOp $R6 $R6 + 1
  ${Loop}

  ; The answer the removal steps read: a plain uninstall, and only a plain uninstall. Set here, once, immediately after the `--updated` scan above.
  ${If} $ClinicUpgrade != "1"
    StrCpy $ClinicPlainUninstall "1"
  ${Else}
    StrCpy $ClinicPlainUninstall ""
  ${EndIf}

  ; 1. Every service, stopped either way: a service whose file is about to change must not be running.
  ;    In this order: the backup service first, so it does not start a run while the rest is being taken down; then the gateway, which talks to the API;
  ;    then the API and the worker, which talk to the database; and the database last.
  DetailPrint "Stopping the clinic's services before anything is removed..."
  !insertmacro StopClinicService "clinic-recovery" "the backups"
  !insertmacro StopClinicService "clinic-gateway" "the gateway"
  !insertmacro StopClinicService "clinic-worker" "the background work"
  !insertmacro StopClinicService "clinic-api" "the clinic's API"
  !insertmacro StopClinicService "kelancare-postgres" "the database"

  ; 1b. **An upgrade deregisters nothing.** (#416) The registration is what the version replacing this one needs: `native-stack.ps1` step 8 and step 9
  ;     run WinSW `uninstall` then `install` against each service before registering it, so the replacement happens inside the step that has proven it
  ;     can create one. Taking them away here leaves a window - the whole of the new install's steps 1 to 8 - in which the machine has no services and
  ;     the clinic is unreachable, and a failure in that window leaves it that way while its data, configuration and logs are all still on the disk.
  ;     A plain uninstall keeps the old behaviour: nothing is coming to re-register them, so they go.
  ${If} $ClinicUpgrade == "1"
    DetailPrint "This is an upgrade: the service registrations stay for the version replacing this one."
    FileWrite $9 "services: stopped, registrations kept - an upgrade replaces them$\r$\n"
    FileSeek $9 0 END
  ${Else}
    !insertmacro RemoveClinicService "clinic-recovery" "the backups"
    !insertmacro RemoveClinicService "clinic-gateway" "the gateway"
    !insertmacro RemoveClinicService "clinic-worker" "the background work"
    !insertmacro RemoveClinicService "clinic-api" "the clinic's API"
    !insertmacro RemoveClinicService "kelancare-postgres" "the database"
  ${EndIf}

  ; 3 and 4 come before 2 on purpose: both run a script out of `$INSTDIR\resources`, and the step that removes the installation takes that folder with
  ; it. On the chosen-folder run the hosts step reported `The argument '...\remove-clinic-host.ps1' to the -File parameter does not exist`
  ; on a script the setup itself had just deleted, and left `127.0.0.1 clinic.local` in the file - a name on a machine that no longer runs the
  ; clinic.
  ; 3. The name this installation put in the hosts file, and only that line: the script reads the file, removes the lines that resolve the clinic's own name
  ;    from loopback, and says how many it removed. Not during an upgrade - the setup that follows needs the name to resolve for its own trust step.
  ${If} $ClinicUpgrade == "1"
    DetailPrint "This is an upgrade: the clinic's name stays in the hosts file for the version replacing this one."
    FileWrite $9 "hosts: kept - an upgrade re-writes it$\r$\n"
    FileSeek $9 0 END
  ${Else}
    DetailPrint "Removing the clinic's name from the hosts file, if this installation added it..."
    nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\remove-clinic-host.ps1" -ClinicAddress "${CLINIC_ADDRESS}"'
    Pop $0
    Pop $2
    DetailPrint "remove-clinic-host.ps1 exited $0 (0 = removed, 3 = there was no line to remove, 1 = the file could not be written): $2"
    FileWrite $9 "hosts: exit $0 - $2$\r$\n"
    FileSeek $9 0 END
  ${EndIf}

  ; T029 (079 WP-06): a workstation's record of which clinic it joined, if this machine has one. Removed before the certificate, because the record
  ; is what points the shell at an address and the certificate is what makes that address trustworthy: a machine that no longer has the product
  ; must not keep either. A host has no such file, so a host's uninstall reads this line and does nothing.
  ${If} ${FileExists} "C:\ProgramData\KelanCare\clinic-address.json"
    DetailPrint "Removing the record of the clinic this computer joined..."
    ; The join wrote one line into this machine's hosts file beside that record, so the two go as one unit: the line is named by its own record
    ; (`hosts-entry.json`), which is why only the line this product wrote is removed and every other line in the file is left as it was. A machine
    ; that joined by the clinic's own name wrote no line at all, and the script says so instead of guessing.
    nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\unjoin-host.ps1" -DataRoot "C:\ProgramData\KelanCare"'
    Pop $0
    Pop $2
    DetailPrint "unjoin-host.ps1 exited $0: $2"
    FileWrite $9 "hosts entry for the joined clinic: exit $0 - $2$\r$\n"
    FileSeek $9 0 END
    Delete "C:\ProgramData\KelanCare\clinic-address.json"
    FileWrite $9 "join record: removed$\r$\n"
    FileSeek $9 0 END
  ${Else}
    FileWrite $9 "join record: none - this computer was not a workstation$\r$\n"
    FileSeek $9 0 END
  ${EndIf}

  ; 4. The certificate this install added, if it added one. Last of the machine's state, because it is the only step whose failure is harmless.
  DetailPrint "Removing the certificate this install added, if it added one..."
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\trust-root.ps1" -Remove'
  Pop $0
  DetailPrint "trust-root.ps1 -Remove exited $0 (0 = removed, 3 = no record of one this product added, so nothing was removed)"

  ; 079 (T029): the inbound rule the install added for the clinic's port, removed the same way and for the same reason - only what this product
  ; added, named by the record the install wrote. `3` is "there was no record", which is the state of a machine that never finished an install.
  DetailPrint "Removing the clinic's firewall rule, if this install added one..."
  ; `resources\`, beside `trust-root.ps1`, and not the installed tree: `Host\app` receives the program and its dependencies, not `deploy\`, and the
  ; payload that carried it is deleted when the install succeeds. A removal script that lived there would be gone exactly when it was needed, and the
  ; rule would outlive the product - which is the one thing the record in ProgramData exists to prevent.
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\firewall-rule.ps1" -Remove'
  Pop $0
  DetailPrint "firewall-rule.ps1 -Remove exited $0 (0 = removed or already gone, 3 = no record of one this product added, so nothing was removed)"

  ; 2. The program itself - the API, the runtime, the database's binaries, the gateway: the tree `native-stack.ps1` installed, which the setup's own folder
  ;    does not contain. Not during an upgrade, where the new version installs over it. Removed only when it is recognisably the clinic's, so a folder
  ;    somebody else put there is left alone.
  ${If} $ClinicUpgrade == "1"
    DetailPrint "This is an upgrade, not an uninstall: the clinic's program stays where the new version expects it."
    FileWrite $9 "installation: kept - the setup is replacing it, not removing it$\r$\n"
    FileSeek $9 0 END
  ${ElseIf} ${FileExists} "$ClinicRoot\Host\bin\WinSW.exe"
  ${AndIf} ${FileExists} "$ClinicRoot\Host\app\dist\server.js"
    DetailPrint "Removing the clinic's installation: $ClinicRoot"
    RMDir /r "$ClinicRoot"
    FileWrite $9 "installation: removed $ClinicRoot$\r$\n"
    FileSeek $9 0 END
  ${Else}
    DetailPrint "The clinic's installation is not where this product puts it ($ClinicRoot); nothing there was removed."
    FileWrite $9 "installation: not found at $ClinicRoot, nothing removed there$\r$\n"
    FileSeek $9 0 END
  ${EndIf}
  ; 4c. The reset shortcut (#531). An uninstall that leaves a Start-menu entry opening a file that is gone is a dead link in front of a person who is
  ;     already having a bad day. An upgrade keeps it: the new version's setup writes it again, and the tool it opens is replaced by the new install.
  ${If} $ClinicUpgrade != "1"
    Delete "$SMPROGRAMS\KelanCare\Reset the administrator password.lnk"
    RMDir "$SMPROGRAMS\KelanCare"
    FileWrite $9 "reset shortcut: removed$\r$\n"
    FileSeek $9 0 END
  ${EndIf}

  ; 5. The folder the earlier name used, so an installation made before the rename does not survive this one.
  !insertmacro RemoveOldInstallFolder "uninstall"

  ; Without the marker a reinstall asks for the clinic's details again, which is right: after an uninstall nobody can tell from here whether the
  ; clinic's data survived, and `bootstrap.js` answers "already exists" if it did.
  Delete "${OWNER_MARKER}"


  ; 5b. Everything else this product puts on a machine, none of which the setup's own folder or the data folder contains (#741 review, the owner's decision:
  ;     an uninstall removes the app and not only the clinic). Each one is removed here rather than in the data block above, because it is the product's
  ;     rather than the clinic's: the shell's profile in the uninstalling user's roaming folder, the installer's own language key, and the record the older
  ;     Docker installation wrote. None of them is touched during an upgrade.
  ${If} $ClinicPlainUninstall == "1"
    ; The shell's profile is per user and per machine installation: the person running this uninstall is one of them, and the others are every profile on
    ; the disk. Both, because "remove everything the app put on this machine" is not true of one of them.
    DetailPrint "Removing the shell's profile..."
    RMDir /r "$APPDATA\clinic-desktop"
    FileWrite $9 "shell profile: removed $APPDATA\clinic-desktop$\r$\n"
    FileSeek $9 0 END
    FindFirst $R5 $R6 "C:\Users\*.*"
    ${Do}
      ${If} $R6 == ""
        ${ExitDo}
      ${EndIf}
      ${If} $R6 != "."
      ${AndIf} $R6 != ".."
        RMDir /r "C:\Users\$R6\AppData\Roaming\clinic-desktop"
      ${EndIf}
      FindNext $R5 $R6
    ${Loop}
    FindClose $R5

    ; The scheduled task the older Docker path registered, and only if it is there: `schtasks` answers non-zero for a task that does not exist, which is
    ; the answer this wants. The native installation registers no task of its own.
    nsExec::ExecToStack 'schtasks /query /tn "Clinic System - start"'
    Pop $0
    ; `ExecToStack` leaves the output on the stack as well, and this call and the one below it used to leave it there: two strings per uninstall that
    ; nothing took, which is the stack the comment on `AskHasOwner` warns about. Popped and recorded, like every other captured call in this file.
    Pop $2
    ${If} $0 == 0
      DetailPrint "Removing the scheduled task the older installation registered..."
      nsExec::ExecToStack 'schtasks /delete /tn "Clinic System - start" /f'
      Pop $0
      Pop $2
      FileWrite $9 "scheduled task Clinic System - start: delete exited $0 - $2$\r$\n"
      FileSeek $9 0 END
    ${EndIf}
    RMDir /r "C:\ProgramData\ClinicInstaller"

    ; `HKLM\Software\KelanCare` holds the language the setup was answered in, and nothing else. An empty key left behind is a key the next install reads
    ; a stale answer out of.
    DeleteRegKey HKLM "Software\KelanCare"
    FileWrite $9 "registry: removed HKLM\Software\KelanCare$\r$\n"
    FileSeek $9 0 END
  ${EndIf}

  ; 6. The clinic's data. **Kept unless the person ticked the box and typed the word on the page** - and then all of it goes: the database, the uploads, the
  ;    configuration and the secrets. Leaving a clinic's signing secrets on a machine it is being given away with is worse than making it set up again.
  ${If} $ClinicUpgrade == "1"
    FileWrite $9 "data: kept - an upgrade keeps the clinic's data$\r$\n"
    FileSeek $9 0 END
  ${ElseIf} $ClinicDataChoice == "delete"
    DetailPrint "Deleting the clinic's data: C:\ProgramData\Kelancare"
    RMDir /r "C:\ProgramData\Kelancare"
    FileWrite $9 "data: deleted C:\ProgramData\Kelancare at the person's request$\r$\n"
    FileSeek $9 0 END
    DetailPrint "The clinic's data was deleted."
  ${Else}
    FileWrite $9 "data: kept in C:\ProgramData\Kelancare$\r\n"
    FileSeek $9 0 END
    DetailPrint "The clinic's data was kept in C:\ProgramData\Kelancare."
  ${EndIf}

  ;    A silent uninstall never sees the page, so `$ClinicDataChoice` stays empty and the clinic keeps its data - which is what a person who scripted the
  ;    uninstall would have to have asked for on purpose, and cannot have.

  ; 7. What is still there. Every path below was asked for above, and every one of them can fail quietly: a file a process still holds, a key this account
  ;    cannot write. The list is written to the result file and shown once, so a half-removed installation is visible now rather than found by the next
  ;    person to install on this machine. A silent uninstall gets the file alone, which is what it is for.
  StrCpy $R2 ""
  !insertmacro CheckRemoved "$ClinicRoot" "the program"
  !insertmacro CheckRemoved "$APPDATA\clinic-desktop" "the shell's profile"
  !insertmacro CheckRemoved "C:\ProgramData\ClinicInstaller" "the older Docker installation's record"
  ${If} $ClinicDataChoice == "delete"
    !insertmacro CheckRemoved "C:\ProgramData\Kelancare" "the clinic's data"
  ${EndIf}
  ${If} $ClinicPlainUninstall == "1"
    EnumRegKey $R3 HKLM "Software\KelanCare" 0
    ${If} $R3 != ""
      StrCpy $R2 "$R2the installer's registry key: HKLM\Software\KelanCare$\r$\n"
    ${EndIf}
  ${EndIf}
  ${If} $R2 != ""
    FileWrite $9 "still on the machine after the uninstall:$\r$\n"
    FileWrite $9 "$R2"
    FileSeek $9 0 END
    ${IfNot} ${Silent}
      StrCpy $R4 $R2 900
      MessageBox MB_ICONEXCLAMATION|MB_OK "$(MsgUninstallLeftBehind)"
    ${EndIf}
  ${Else}
    FileWrite $9 "nothing this uninstall was asked to remove is still on the machine$\r$\n"
    FileSeek $9 0 END
  ${EndIf}

  FileClose $9
  StrCpy $UninstallResultOpen 0
!macroend

; One path this uninstall was asked to take away, and whether it went. `$R2` collects the ones that did not, with what each one is.
!macro CheckRemoved PATH WHAT
  ${If} ${FileExists} "${PATH}"
    StrCpy $R2 "$R2${WHAT}: ${PATH}$\r$\n"
  ${EndIf}
!macroend

; 079: the clinic asked the two questions its own screens ask - can it hand a second computer a root to trust, and does it know that its backup
; service is installed - as its Owner, over its own address, once the Owner exists and this machine trusts the certificate.
;
; `assert-clinic-ready.ps1` exits 0 when both answer; 1 when the Owner's authority was not there, so neither question was answered - the sign-in was
; refused, or the clinic did not accept the session it opened; 2 when the clinic refused to mint a pairing code because it has no root certificate;
; 3 when it reports no backup service; 4 when it did not answer at all; 5 when the clinic cannot see a backup service the machine has on the layout
; where it can read the record. Every non-zero answer is a setup that must not say it finished, and all of them stop here with one sentence and one
; code, because from the person's side they are one thing: a clinic that is up and is not a host. The code is 15, the same one install-host uses for
; a clinic still running settings older than its installation.
;
; `!ifndef BUILD_UNINSTALLER` for the same reason the call above carries it: this function reads `$ClinicOwnerEmail` and `$ClinicPasswordFile`, which
; the page declares only in the setup's pass. Defined in both passes it is `warning 6000` in the uninstaller's, and that compile fails on a warning.
!ifndef BUILD_UNINSTALLER
Function AssertClinicReady
  DetailPrint "The clinic is asked whether it can pair a computer and whether it knows its backup service..."
  ; The Owner's password lives in a file, not in an argument: a process list would show an argument. If the file is gone by now there is nothing to
  ; sign in with, and this step says so in the result file rather than failing an installation for a file in %TEMP%.
  ${IfNot} ${FileExists} "$ClinicPasswordFile"
    DetailPrint "The clinic was not asked: the Owner's password file is not there any more ($ClinicPasswordFile)."
    !insertmacro AppendResultLine "the clinic was not asked whether it is ready - the Owner's password file is gone"
    Return
  ${EndIf}
  nsExec::ExecToStack /TIMEOUT=300000 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\payload\deploy\windows\setup\assert-clinic-ready.ps1" -Address "${CLINIC_ADDRESS}" -Email "$ClinicOwnerEmail" -PasswordFile "$ClinicPasswordFile" -EnvFile "${CLINIC_ENV}"'
  ; **Not `$0` or `$1`.** This function is called in the middle of the install, where `$1` holds install-host.ps1's exit code and `$0` holds
  ; trust-root.ps1's - both are appended to the result file after this returns, and `$1 == 0` is what decides whether the version record is written at
  ; all. Popping the stack into those two put this script's output where install-host's exit code belonged: the record said "install-host.ps1 exit:
  ; <four lines of the check's output>", the record step below was skipped because that is not 0, and the update gate found no version and refused
  ; every update - the #409 defect the comment above describes, reintroduced by two lines. `$R4` and `$R5` are free here: the parameter parsing that
  ; uses them finished before the pages, and nothing after this call reads them.
  Pop $R4
  Pop $R5
  DetailPrint "assert-clinic-ready.ps1 exited $R4"
  ; **The script's words as well as its code.** The record kept the code and dropped the sentence, so a run that failed here left "2 = no root
  ; certificate to pair with" for the next reader - who then went looking at a certificate the clinic had never opened, which is exactly what the
  ; first run of this step did. A record that keeps the code and drops the sentence is worse than no record, because it looks complete.
  !insertmacro AppendResultLine "assert-clinic-ready.ps1 exited $R4, and it said:"
  !insertmacro AppendResultLine "$R5"
  ${If} $R4 != 0
    ; Which of the two did not answer is the exit code's own language: 1 is the Owner's authority, 2 is the root certificate, 3 is the backup service,
    ; 4 is no answer at all, 5 is a clinic that cannot see a backup service the machine has. The record does not repeat that legend: the script's own
    ; sentence is two lines above, in the same file, and it names the case in words a person can act on.
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "$(MsgClinicNotReady)"
    ${EndIf}
    SetErrorLevel 15
    Quit
  ${EndIf}
  !insertmacro AppendResultLine "the clinic can pair a computer and knows its backup service is installed"
FunctionEnd
!endif
