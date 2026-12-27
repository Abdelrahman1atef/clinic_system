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

; 079 (#592): the language id of Arabic, defined here rather than taken from the compiler.
;
; `makensis` only defines `LANG_ARABIC` once a language file for Arabic has been loaded, and this file is compiled *before* that happens:
; electron-builder loads the languages from `addLangs`, which is inserted after the pages, while the functions below are compiled where they are
; written. A `${LANG_ARABIC}` in one of them is therefore "unknown variable/constant" at compile time - and `-WX` makes that a failed build, which is
; how this line was found. 1025 is the id the language file itself carries and the id electron-builder's `ar_SA` maps to.
!ifndef LANG_ARABIC
  !define LANG_ARABIC 1025
!endif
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
Var SpecialtyPageDialog
; #743: the upgrade page's dialog, which is the clinic page's slot with nothing to fill in.
Var ClinicUpgradeDialog
; 079: the clinic page answers this when it shows, and the specialty page is asked only then - a clinic that already has an Owner is asked nothing.
Var ClinicHasOwner
Var ClinicNameEnField
Var ClinicNameArField
Var ClinicCountryField
Var ClinicSpecialtyField
Var ClinicOwnerEmailField
Var ClinicOwnerNameField
Var ClinicPasswordField
Var ClinicPasswordAgainField
Var ClinicShowPassword
Var ClinicNameEn
Var ClinicNameAr
Var ClinicCountry
Var ClinicSpecialty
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
    StrCpy $ClinicError "$(ClinicErrName)"
    Return
  ${EndIf}
  ; #920: everything an Owner needs, on its own, because the appoint page has no clinic name to check and still has to refuse an address or a
  ; password that would leave a clinic nobody can sign in to.
  Call ValidateOwnerAnswers
FunctionEnd

Function ValidateOwnerAnswers
  ; Reset here as well as in the caller: the appoint page calls this on its own, and an error left from an earlier attempt would refuse a page that is now
  ; correct.
  StrCpy $ClinicError ""
  StrCpy $ClinicErrorField ""

  ${If} $ClinicOwnerEmail == ""
    StrCpy $ClinicErrorField "the Owner's e-mail"
    StrCpy $ClinicError "$(ClinicErrEmailEmpty)"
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
    StrCpy $ClinicError "$(ClinicErrEmailNoAt)"
    Return
  ${EndIf}
  ${If} $R2 == ""
    StrCpy $ClinicErrorField "the Owner's e-mail"
    StrCpy $ClinicError "$(ClinicErrEmailNoDot)"
    Return
  ${EndIf}

  ${If} $ClinicPassword == ""
    StrCpy $ClinicErrorField "the Owner's password"
    StrCpy $ClinicError "$(ClinicErrPasswordEmpty)"
    Return
  ${EndIf}
  ${If} $ClinicPassword != $ClinicPasswordAgain
    StrCpy $ClinicErrorField "the Owner's password"
    StrCpy $ClinicError "$(ClinicErrPasswordMismatch)"
    Return
  ${EndIf}
  StrLen $0 $ClinicPassword
  ${If} $0 < 8
    StrCpy $ClinicErrorField "the Owner's password"
    StrCpy $ClinicError "$(ClinicErrPasswordShort)"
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
    StrCpy $ClinicError "$(ClinicErrNoCapital)"
    Return
  ${EndIf}
  ${If} $R3 == 0
    StrCpy $ClinicErrorField "the Owner's password"
    StrCpy $ClinicError "$(ClinicErrNoSmall)"
    Return
  ${EndIf}
  ${If} $R4 == 0
    StrCpy $ClinicErrorField "the Owner's password"
    StrCpy $ClinicError "$(ClinicErrNoDigit)"
    Return
  ${EndIf}
FunctionEnd

; The countries the product runs in (`server/src/shared/operating-countries.ts`). The country decides the time zone and the currency, so it is asked
; rather than guessed; Egypt is first because the clinic this build is for is there.
; The wizard's header text lives in a function of its own, and that function is defined by a macro `customPageAfterChangeDir` expands rather than
; written here. electron-builder puts a custom include at the top of the script it generates - before `!include "MUI2.nsh"` - so `MUI_HEADER_TEXT` does
; not exist yet at this point in the compile. A macro expanded later does exist by then, and the function it defines is compiled there.
; 079 (#592): every word this page says, in both languages the setup offers.
;
; These are `LangString`s rather than literals because the setup now asks which language to run in before it starts, and a page that answers in English
; after a person chose Arabic is worse than never having offered the choice. They are declared in a macro and expanded from `customHeader`, which is
; the first point at which the language files are loaded: a `LangString` compiled before `LoadLanguageFile` is `warning 7025`, and this build treats
; a warning as an error.
;
; The English text is unchanged, word for word. The country list on this page is not here: it is a list of names the page reads back to decide the
; clinic's country code (`Egypt` -> `EG`), so translating the names would mean translating the value they carry, which is a different change from
; translating what a person reads.
!macro ClinicPageStrings
  LangString ClinicTitle ${LANG_ENGLISH} "The clinic"
  LangString ClinicTitle ${LANG_ARABIC} "العيادة"
  LangString ClinicSubtitle ${LANG_ENGLISH} "Its name, its country, and the sign-in for its Owner."
  LangString ClinicSubtitle ${LANG_ARABIC} "اسمها، وبلدها، وبيانات دخول مالكها."

  LangString ClinicIntro ${LANG_ENGLISH} "The setup is about to install the clinic's database, its services and its certificate on this computer.$\r$\nThese answers are the clinic's name and how its Owner signs in. This page appears once, when the clinic is created; running the setup again does not ask, and does not change the Owner's sign-in. The Owner can change the password later from inside the app."
  LangString ClinicIntro ${LANG_ARABIC} "هذا التثبيت على وشك تثبيت قاعدة بيانات العيادة وخدماتها وشهادتها على هذا الجهاز.$\r$\nهذه الإجابات هي اسم العيادة وطريقة دخول مالكها. تظهر هذه الصفحة مرة واحدة عند إنشاء العيادة؛ وإعادة تشغيل التثبيت لا تسأل ولا تغيّر بيانات دخول المالك. ويمكن للمالك تغيير كلمة المرور لاحقًا من داخل التطبيق."

  LangString ClinicNameEnLabel ${LANG_ENGLISH} "Clinic name (English)"
  LangString ClinicNameEnLabel ${LANG_ARABIC} "اسم العيادة (بالإنجليزية)"
  LangString ClinicNameArLabel ${LANG_ENGLISH} "Clinic name (Arabic)"
  LangString ClinicNameArLabel ${LANG_ARABIC} "اسم العيادة (بالعربية)"
  LangString ClinicCountryLabel ${LANG_ENGLISH} "Country"
  LangString ClinicCountryLabel ${LANG_ARABIC} "البلد"
  LangString ClinicEmailLabel ${LANG_ENGLISH} "Owner's e-mail"
  LangString ClinicEmailLabel ${LANG_ARABIC} "البريد الإلكتروني للمالك"
  LangString ClinicOwnerNameLabel ${LANG_ENGLISH} "Your name (optional)"
  LangString ClinicOwnerNameLabel ${LANG_ARABIC} "اسمك (اختياري)"
  LangString ClinicPasswordLabel ${LANG_ENGLISH} "Owner's password"
  LangString ClinicPasswordLabel ${LANG_ARABIC} "كلمة مرور المالك"
  LangString ClinicPasswordAgainLabel ${LANG_ENGLISH} "The same password again"
  LangString ClinicPasswordAgainLabel ${LANG_ARABIC} "كلمة المرور مرة أخرى"
  LangString ClinicShowPassword ${LANG_ENGLISH} "Show the password"
  LangString ClinicShowPassword ${LANG_ARABIC} "إظهار كلمة المرور"
  LangString ClinicPasswordHint ${LANG_ENGLISH} "At least 8 characters, with a capital letter, a small letter and a digit."
  LangString ClinicPasswordHint ${LANG_ARABIC} "8 أحرف على الأقل، بحرف كبير وحرف صغير ورقم."

  LangString ClinicErrName ${LANG_ENGLISH} "The clinic needs a name in English.$\r$\n$\r$\nIt is what the clinic is called on every screen and on every printed invoice."
  LangString ClinicErrName ${LANG_ARABIC} "العيادة تحتاج اسمًا بالإنجليزية.$\r$\n$\r$\nفهو الاسم الذي تُعرف به العيادة على كل شاشة وعلى كل فاتورة مطبوعة."
  LangString ClinicErrEmailEmpty ${LANG_ENGLISH} "The Owner needs an e-mail address - it is the name they sign in with."
  LangString ClinicErrEmailEmpty ${LANG_ARABIC} "المالك يحتاج بريدًا إلكترونيًا - فهو الاسم الذي يدخل به."
  LangString ClinicErrEmailNoAt ${LANG_ENGLISH} "That e-mail address has no @ in it.$\r$\n$\r$\nIt should look like name@clinic.com."
  LangString ClinicErrEmailNoAt ${LANG_ARABIC} "هذا البريد الإلكتروني لا يحتوي على @.$\r$\n$\r$\nيجب أن يكون بالشكل name@clinic.com."
  LangString ClinicErrEmailNoDot ${LANG_ENGLISH} "That e-mail address has no dot in it.$\r$\n$\r$\nIt should look like name@clinic.com."
  LangString ClinicErrEmailNoDot ${LANG_ARABIC} "هذا البريد الإلكتروني لا يحتوي على نقطة.$\r$\n$\r$\nيجب أن يكون بالشكل name@clinic.com."
  LangString ClinicErrPasswordEmpty ${LANG_ENGLISH} "The Owner needs a password to sign in with."
  LangString ClinicErrPasswordEmpty ${LANG_ARABIC} "المالك يحتاج كلمة مرور يدخل بها."
  LangString ClinicErrPasswordMismatch ${LANG_ENGLISH} "The two passwords are not the same.$\r$\n$\r$\nType it again in both boxes - a password typed once and mistyped is a clinic nobody can sign in to."
  LangString ClinicErrPasswordMismatch ${LANG_ARABIC} "كلمتا المرور غير متطابقتين.$\r$\n$\r$\nاكتبها مرة أخرى في الحقلين - كلمة مرور مكتوبة مرة واحدة بخطأ تعني عيادة لا يستطيع أحد الدخول إليها."
  LangString ClinicErrPasswordShort ${LANG_ENGLISH} "The password is too short: it needs at least 8 characters."
  LangString ClinicErrPasswordShort ${LANG_ARABIC} "كلمة المرور قصيرة جدًا: تحتاج 8 أحرف على الأقل."
  LangString ClinicErrNoCapital ${LANG_ENGLISH} "The password has no capital letter in it.$\r$\n$\r$\nIt needs at least 8 characters, with a capital letter, a small letter and a digit - for example Clinic2026."
  LangString ClinicErrNoCapital ${LANG_ARABIC} "كلمة المرور لا تحتوي على حرف كبير.$\r$\n$\r$\nتحتاج 8 أحرف على الأقل، بحرف كبير وحرف صغير ورقم - مثل Clinic2026."
  LangString ClinicErrNoSmall ${LANG_ENGLISH} "The password has no small letter in it.$\r$\n$\r$\nIt needs at least 8 characters, with a capital letter, a small letter and a digit - for example Clinic2026."
  LangString ClinicErrNoSmall ${LANG_ARABIC} "كلمة المرور لا تحتوي على حرف صغير.$\r$\n$\r$\nتحتاج 8 أحرف على الأقل، بحرف كبير وحرف صغير ورقم - مثل Clinic2026."
  LangString ClinicErrNoDigit ${LANG_ENGLISH} "The password has no digit in it.$\r$\n$\r$\nIt needs at least 8 characters, with a capital letter, a small letter and a digit - for example Clinic2026."
  LangString ClinicErrNoDigit ${LANG_ARABIC} "كلمة المرور لا تحتوي على رقم.$\r$\n$\r$\nتحتاج 8 أحرف على الأقل، بحرف كبير وحرف صغير ورقم - مثل Clinic2026."

  ; #920: the page a clinic with no Owner gets, which offers the repair rather than refusing. The sentences say what is wrong, what will happen, and
  ; that nothing else on the machine changes - the person reading it is standing in a clinic.
  LangString ClinicAppointTitle ${LANG_ENGLISH} "This clinic has no Owner"
  LangString ClinicAppointTitle ${LANG_ARABIC} "هذه العيادة بلا مالك"
  LangString ClinicAppointSubtitle ${LANG_ENGLISH} "The program is installed; the account that owns the clinic is not."
  LangString ClinicAppointSubtitle ${LANG_ARABIC} "البرنامج مثبَّت، لكن الحساب الذي يملك العيادة غير موجود."
  LangString ClinicAppointIntro ${LANG_ENGLISH} "This computer already runs a clinic, and its database answers that it has no active Owner, so nobody can open the clinic's settings. Fill this in and the setup will appoint one. Nothing else on this computer is changed: the clinic's name, its patients, its appointments, its invoices and its backups stay exactly as they are.$\r$\n$\r$\nThis is only offered while the clinic has no Owner at all. If an Owner exists, the setup does not ask."
  LangString ClinicAppointIntro ${LANG_ARABIC} "هذا الجهاز عليه عيادة بالفعل، وقاعدة بياناتها تجيب بأنه لا يوجد مالك نشط، فلا يستطيع أحد فتح إعدادات العيادة. املأ ما يلي وسيعيِّن التثبيت مالكًا. لا يتغير أي شيء آخر على هذا الجهاز: اسم العيادة ومرضاها ومواعيدها وفواتيرها ونسخها الاحتياطية تبقى كما هي تمامًا.$\r$\n$\r$\nهذا العرض لا يظهر إلا حين لا يكون للعيادة مالك على الإطلاق. فإن وُجد مالك فلا يسأل التثبيت."
  ; #743: the one page an upgrade gets. It asks nothing, because there is nothing an upgrade can be told that it does not already have.
  LangString ClinicKeptTitle ${LANG_ENGLISH} "Your clinic is kept"
  LangString ClinicKeptTitle ${LANG_ARABIC} "عيادتك محفوظة"
  LangString ClinicKeptSubtitle ${LANG_ENGLISH} "Only the program is being updated."
  LangString ClinicKeptSubtitle ${LANG_ARABIC} "البرنامج فقط هو الذي يُحدَّث."
  LangString ClinicKept ${LANG_ENGLISH} "This computer already runs a clinic, so this setup is an update, not a new installation.$\r$\n$\r$\nIts name, its Owner's sign-in, its patients, its appointments, its invoices and its backups stay exactly as they are. Nothing here asks for them again, and nothing here replaces them.$\r$\n$\r$\nPress Next to update the program."
  LangString ClinicKept ${LANG_ARABIC} "هذا الجهاز عليه عيادة بالفعل، فهذا التثبيت تحديث وليس تثبيتًا جديدًا.$\r$\n$\r$\nاسمها وبيانات دخول المالك والمرضى والمواعيد والفواتير والنسخ الاحتياطية تبقى كما هي تمامًا. لا شيء هنا يطلبها من جديد، ولا شيء هنا يستبدلها.$\r$\n$\r$\nاضغط التالي لتحديث البرنامج."
!macroend

; 079 (specialty at setup): the second question, on a page of its own.
;
; It is not on the clinic page because that page is full. The intro takes two lines and the fields run to 138 of the 140 dialog units the page has, and
; the only way to fit a fifth control in was to take the width from the country's list - the one field on the page a person reads most carefully. A page
; of its own costs one click, keeps every row at the width it was designed at, and the answer is worth a click: it decides which modules the clinic runs.
;
; The two entries in the list are not translated, for the reason the country list is not: the page reads the selected name back to decide the slug it
; writes, so translating the name would mean translating the value it carries.
!macro SpecialtyPageStrings
  LangString SpecialtyTitle ${LANG_ENGLISH} "What kind of clinic"
  LangString SpecialtyTitle ${LANG_ARABIC} "نوع العيادة"
  LangString SpecialtySubtitle ${LANG_ENGLISH} "The work this clinic does."
  LangString SpecialtySubtitle ${LANG_ARABIC} "العمل الذي تقوم به هذه العيادة."
  LangString SpecialtyIntro ${LANG_ENGLISH} "This decides which parts of the program the clinic gets. A dental clinic has the dental chart and the periodontal exam, and no skin record; a dermatology clinic has the skin record, and no dental chart. Choose the one this clinic works in.$\r$\n$\r$\nIt is asked once, here. The program has no screen that changes it afterwards - a clinic that needs another one contacts support rather than reinstalling."
  LangString SpecialtyIntro ${LANG_ARABIC} "هذا يحدد أجزاء البرنامج التي تحصل عليها العيادة. عيادة الأسنان لها مخطط الأسنان وفحص اللثة ولا سجل جلدي لها، وعيادة الأمراض الجلدية لها السجل الجلدي ولا مخطط أسنان لها. اختر ما تعمل به هذه العيادة.$\r$\n$\r$\nيُسأل هذا مرة واحدة هنا. ولا توجد في البرنامج شاشة تغيّره بعد ذلك - فإن احتاجت العيادة تخصصًا آخر تواصلت مع الدعم بدلًا من إعادة التثبيت."
  LangString SpecialtyLabel ${LANG_ENGLISH} "Specialty"
  LangString SpecialtyLabel ${LANG_ARABIC} "التخصص"
!macroend

!macro SpecialtyHeaderFunction
  Function SpecialtyPageHeader
    !insertmacro MUI_HEADER_TEXT "$(SpecialtyTitle)" "$(SpecialtySubtitle)"
  FunctionEnd
!macroend

!macro ClinicHeaderFunction
  Function ClinicPageHeader
    !insertmacro MUI_HEADER_TEXT "$(ClinicTitle)" "$(ClinicSubtitle)"
  FunctionEnd
!macroend

; #920: the header of the page that offers the repair.
!macro ClinicAppointHeaderFunction
  Function ClinicAppointPageHeader
    !insertmacro MUI_HEADER_TEXT "$(ClinicAppointTitle)" "$(ClinicAppointSubtitle)"
  FunctionEnd
!macroend

; #743: the page an upgrade gets instead of the two that ask for a clinic.
!macro ClinicUpgradeHeaderFunction
  Function ClinicUpgradePageHeader
    !insertmacro MUI_HEADER_TEXT "$(ClinicKeptTitle)" "$(ClinicKeptSubtitle)"
  FunctionEnd
!macroend


Function ClinicPageCreate
  ; The directory page has run, so `$INSTDIR` is the folder the person chose. This is the first place the page can read it: a macro at the top of
  ; `customPageAfterChangeDir` is expanded at script scope, where NSIS refuses `StrCpy` ("not valid outside Section or Function").
  !insertmacro ResolveClinicPaths
  ; #743: a computer that already runs a clinic is an upgrade, and an upgrade is not asked to describe a clinic. This is checked before the database
  ; is asked anything, because the database is asked through the copy of the program the previous install left behind - the one thing an upgrade
  ; cannot rely on. See `DetectExistingInstallation` for why the configuration file, and not the folder, decides it.
  Call DetectExistingInstallation
  ${If} $ClinicInstalled == "1"
    ; #920: a clinic is on this computer. Whether this run asks for anything depends on one question, and it is the database's: does that clinic have an
    ; active Owner? "Yes" or "cannot tell" means the program is updated and nothing is asked; "no" is the state nothing in this product could repair
    ; before, and the page offers the repair instead of refusing.
    Call AskHasOwner
    StrCpy $ClinicCheckAtPages "$ClinicCheckLine"
    ${If} $2 == 1
      StrCpy $ClinicPageIsAppoint "1"
      ; The specialty is not asked again: the clinic already answered that when it was created.
      StrCpy $ClinicHasOwner ""
      DetailPrint "This computer already runs a clinic, and it has no active Owner: this run offers to appoint one."
      ; #961: the header is a function that exists only when `customHeader` has been expanded. A pass that compiles this file to photograph the pages -
      ; without running the whole installer - has no header, and an unconditional `Call` there is a runtime error ("resolving install function
      ; ClinicAppointPageHeader") rather than a page. Asked for by address, the page works either way and loses nothing but its heading in a pass that
      ; never shows one.
      ;
      ; The name reaches `GetFunctionAddress` in a variable, and that is the part that matters: a literal - quoted or not - is resolved while the script
      ; is assembled, which is how the same error came back twice from a call that was already guarded. A value in a register is only read when the page
      ; runs, so a function this pass never defines is a zero instead of a build that stops.
      StrCpy $R8 "ClinicAppointPageHeader"
      GetFunctionAddress $R9 $R8
      ${If} $R9 != 0
        ; `Call $R9`, never `Call ClinicAppointPageHeader`: a bare name is resolved while the script is assembled, so the guard would never be reached.
        Call $R9
      ${EndIf}
      nsDialogs::Create 1018
      Pop $ClinicUpgradeDialog
      ${If} $ClinicUpgradeDialog == error
        Abort
      ${EndIf}
      ${If} $LANGUAGE == ${LANG_ARABIC}
        nsDialogs::SetRTL 1
      ${EndIf}
      ${NSD_CreateLabel} 0 0 100% 34u "$(ClinicAppointIntro)"
      Pop $0
      ${NSD_CreateLabel} 0 38u 40% 12u "$(ClinicEmailLabel)"
      Pop $0
      ${NSD_CreateText} 42% 36u 58% 13u "$ClinicOwnerEmail"
      Pop $ClinicOwnerEmailField
      ${NSD_CreateLabel} 0 54u 40% 12u "$(ClinicOwnerNameLabel)"
      Pop $0
      ${NSD_CreateText} 42% 52u 58% 13u "$ClinicOwnerName"
      Pop $ClinicOwnerNameField
      ${NSD_CreateLabel} 0 70u 40% 12u "$(ClinicPasswordLabel)"
      Pop $0
      ${NSD_CreatePassword} 42% 68u 58% 13u "$ClinicPassword"
      Pop $ClinicPasswordField
      ${NSD_CreateLabel} 0 86u 40% 12u "$(ClinicPasswordAgainLabel)"
      Pop $0
      ${NSD_CreatePassword} 42% 84u 58% 13u "$ClinicPasswordAgain"
      Pop $ClinicPasswordAgainField
      ; Without this the page paints and its controls never appear: the person is shown an empty page, the leave function reads empty boxes, and the
      ; refusal they get names a field with no box to type in - which is the loop this page exists to end. Every branch of this function that creates
      ; controls has to reach it.
      nsDialogs::Show
      Return
    ${EndIf}
    StrCpy $ClinicPageIsUpgrade "1"
    ; The specialty is asked on the page after this one, and it reads this: a clinic that was not asked for is not asked its specialty again either.
    StrCpy $ClinicHasOwner ""
    DetailPrint "This computer already runs a clinic; this setup updates the program and keeps it."
    StrCpy $R8 "ClinicUpgradePageHeader"
    GetFunctionAddress $R9 $R8
    ${If} $R9 != 0
      Call $R9
    ${EndIf}
    nsDialogs::Create 1018
    Pop $ClinicUpgradeDialog
    ${If} $ClinicUpgradeDialog == error
      Abort
    ${EndIf}
    ${If} $LANGUAGE == ${LANG_ARABIC}
      nsDialogs::SetRTL 1
    ${EndIf}
    ${NSD_CreateLabel} 0 0 100% 90u "$(ClinicKept)"
    Pop $0
    ; The same rule as the appoint page above: controls that are never shown are an empty page.
    nsDialogs::Show
    Return
  ${EndIf}
  ; A clinic that already has an Owner is not asked again: the answers would be ignored, and a person who typed them would believe they had changed
  ; the Owner's password. The answer comes from the clinic's own database, through the CLI the previous install left behind - so an installation
  ; whose Owner was never created, or whose Owner has since been deleted, still gets the page and can be put right by running the setup again. With
  ; no installation to ask (a first install, or one whose database is down) the page appears, which is the safe answer.
  Call AskHasOwner
  ; #743: what that answered, kept for the result file. This runs before the result file exists (it is opened in `customInstall`), so it is held in a
  ; variable and written there.
  StrCpy $ClinicCheckAtPages "$ClinicCheckLine"
  ${If} $2 == 0
    Abort
  ${EndIf}
  StrCpy $ClinicHasOwner "1"
  ; The header is a macro expanded from `customPageAfterChangeDir`, so it exists only in a pass that expands that macro. Asked for by address, the page
  ; runs in a pass that compiles the pages on their own and loses only its heading there.
  StrCpy $R8 "ClinicPageHeader"
  GetFunctionAddress $R9 $R8
  ${If} $R9 != 0
    Call $R9
  ${EndIf}
  nsDialogs::Create 1018
  Pop $ClinicPageDialog
  ${If} $ClinicPageDialog == error
    Abort
  ${EndIf}
  ; #592: in Arabic this page is read from the right, so it is drawn from the right: the plug-in mirrors the page and every control on it, which is
  ; why the coordinates below stay in one reading order rather than being written twice. It has to be set before the first control exists.
  ${If} $LANGUAGE == ${LANG_ARABIC}
    nsDialogs::SetRTL 1
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 26u "$(ClinicIntro)"
  Pop $0

  ${NSD_CreateLabel} 0 30u 40% 12u "$(ClinicNameEnLabel)"
  Pop $0
  ${NSD_CreateText} 42% 28u 58% 13u "$ClinicNameEn"
  Pop $ClinicNameEnField

  ${NSD_CreateLabel} 0 42u 40% 12u "$(ClinicNameArLabel)"
  Pop $0
  ${NSD_CreateText} 42% 40u 58% 13u "$ClinicNameAr"
  Pop $ClinicNameArField

  ${NSD_CreateLabel} 0 54u 40% 12u "$(ClinicCountryLabel)"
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

  ${NSD_CreateLabel} 0 66u 40% 12u "$(ClinicEmailLabel)"
  Pop $0
  ${NSD_CreateText} 42% 64u 58% 13u "$ClinicOwnerEmail"
  Pop $ClinicOwnerEmailField

  ; #450: the Owner's name, and it may be left empty. A clinic that does not want to type it during the setup is not stopped here - the app greets the
  ; person by name once it is set under *Users*, and until then it greets them without one. What is not allowed is a name nobody typed arriving in the
  ; database: that is what the CLI used to do ("Owner" / "Account"), and the Owner's dashboard read it back as *OWNER account*.
  ${NSD_CreateLabel} 0 78u 40% 12u "$(ClinicOwnerNameLabel)"
  Pop $0
  ${NSD_CreateText} 42% 76u 58% 13u "$ClinicOwnerName"
  Pop $ClinicOwnerNameField

  ${NSD_CreateLabel} 0 90u 40% 12u "$(ClinicPasswordLabel)"
  Pop $0
  ${NSD_CreatePassword} 42% 88u 58% 13u "$ClinicPassword"
  Pop $ClinicPasswordField

  ${NSD_CreateLabel} 0 102u 40% 12u "$(ClinicPasswordAgainLabel)"
  Pop $0
  ${NSD_CreatePassword} 42% 100u 58% 13u "$ClinicPasswordAgain"
  Pop $ClinicPasswordAgainField

  ; #371: a password field with no way to see what was typed, on the screen that creates the only account on the machine. The Owner asked for it after
  ; mistyping his own address and having no way to check either field. It reveals **both** fields or neither: a toggle that showed one and not the other
  ; would let the two disagree while the person is comparing them, which is the one thing this page must not do.
  ${NSD_CreateCheckbox} 42% 112u 58% 12u "$(ClinicShowPassword)"
  Pop $ClinicShowPassword
  ${NSD_OnClick} $ClinicShowPassword RevealPassword

  ${NSD_CreateLabel} 0 126u 100% 12u "$(ClinicPasswordHint)"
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
  ; #743: the upgrade page asks nothing and records nothing. Without this the leave function would read six empty boxes, refuse the empty clinic
  ; name, and put the person in a loop they cannot leave.
  ${If} $ClinicPageIsUpgrade == "1"
    Return
  ${EndIf}
  ; #920: the appoint page asks for the three things an appointment needs and nothing else - no clinic name, no country, no specialty. The clinic's
  ; name is a fact about a clinic that is already there, and the specialty was answered when it was created.
  ${If} $ClinicPageIsAppoint == "1"
    ${NSD_GetText} $ClinicOwnerEmailField $ClinicOwnerEmail
    ${NSD_GetText} $ClinicOwnerNameField $ClinicOwnerName
    ${NSD_GetText} $ClinicPasswordField $ClinicPassword
    ${NSD_GetText} $ClinicPasswordAgainField $ClinicPasswordAgain
    ; The same rules the clinic page applies, through the same function: an appointment that set a weak password would be a way in for anybody who
    ; guessed it, and two ways of validating one account is how the two drift apart.
    Call ValidateOwnerAnswers
    ${If} $ClinicError != ""
      MessageBox MB_ICONEXCLAMATION|MB_OK "$ClinicError"
      Abort
    ${EndIf}
    ; #920: the two files `create-owner.ps1` is handed, written here. On the clinic path the specialty page writes them, and that page cannot run on this
    ; one - it aborts when no clinic is being asked for - so without this the wizard would pass two files nobody wrote, the address would arrive empty,
    ; and the run would refuse after the program was already installed.
    StrCpy $ClinicValuesFile "$TEMP\kelancare-clinic.txt"
    StrCpy $ClinicPasswordFile "$TEMP\kelancare-owner-password.txt"
    Call WriteClinicValues
    Return
  ${EndIf}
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

FunctionEnd


/**
 * 079 (specialty at setup): the clinic's specialty, on a page of its own, and the values file that carries it.
 *
 * The file is written here rather than on the clinic page because this is the page that answers the last of its six lines: the clinic page has
 * already handed its five to the variables, and one writer that writes the whole file once is what keeps a second writer - and its second byte order
 * mark - from being needed at all.
 */
Function SpecialtyPageCreate
  ; The same guard as the clinic page: a clinic that already has an Owner is asked nothing, and this page must not appear on its own after that page
  ; was skipped.
  ${If} $ClinicHasOwner != "1"
    Abort
  ${EndIf}
  StrCpy $R8 "SpecialtyPageHeader"
  GetFunctionAddress $R9 $R8
  ${If} $R9 != 0
    Call $R9
  ${EndIf}
  nsDialogs::Create 1018
  Pop $SpecialtyPageDialog
  ${If} $SpecialtyPageDialog == error
    Abort
  ${EndIf}
  ; #592: drawn from the right in Arabic, like the page before it, and set before the first control exists.
  ${If} $LANGUAGE == ${LANG_ARABIC}
    nsDialogs::SetRTL 1
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 30u "$(SpecialtyIntro)"
  Pop $0

  ${NSD_CreateLabel} 0 36u 40% 12u "$(SpecialtyLabel)"
  Pop $0
  ${NSD_CreateDropList} 42% 34u 58% 60u ""
  Pop $ClinicSpecialtyField
  ${NSD_CB_AddString} $ClinicSpecialtyField "Dentistry"
  ${NSD_CB_AddString} $ClinicSpecialtyField "Dermatology"
  ; The box has no empty state - one of the two is always selected - because a clinic with no specialty would run every module, which is the state this
  ; question exists to end.
  ${If} $ClinicSpecialty == "dermatology"
    ${NSD_CB_SelectString} $ClinicSpecialtyField "Dermatology"
  ${Else}
    ${NSD_CB_SelectString} $ClinicSpecialtyField "Dentistry"
  ${EndIf}

  nsDialogs::Show
FunctionEnd

Function SpecialtyPageLeave
  ; The slug, not the name on the list: `bootstrap --specialty` takes the registry's slug.
  ${NSD_GetText} $ClinicSpecialtyField $ClinicSpecialty
  ${If} $ClinicSpecialty == "Dermatology"
    StrCpy $ClinicSpecialty "dermatology"
  ${Else}
    StrCpy $ClinicSpecialty "dentistry"
  ${EndIf}
  ; The values, in a file, for `create-owner.ps1`: a command line crosses the console's code page on its way to the process that writes the clinic's
  ; name, and one mis-decoded byte is a clinic whose Arabic name is unreadable. This installer writes UTF-16, and the script converts it to the UTF-8
  ; the CLI reads. Six lines, one per value, in this order: the script reads them by position. The fifth (the Owner's name) may be empty - the script
  ; leaves it out of what it hands the CLI rather than passing a blank name, and the interface greets a person who has none. The sixth is the specialty's
  ; slug (079); a script older than this line ignores it and the CLI falls back to dentistry, which is what every install was before.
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
  FileWriteUTF16LE $0 "$ClinicSpecialty$\r$\n"
  FileClose $0
  FileOpen $0 "$ClinicPasswordFile" w
  FileWriteByte $0 0xFF
  FileWriteByte $0 0xFE
  FileWriteUTF16LE $0 "$ClinicPassword"
  FileClose $0
FunctionEnd

!endif
