; 079 (#749): the page that asks a clinic where its backups go, and where the key that opens them is kept.
;
; Why it is a page and not a default: the backup service is installed by this setup, and a service with no destination and no key is a service that
; makes no backups - the state the product shipped in until now, with a screen that said so and nothing that could be done about it. Both answers are
; a fact about this clinic (which disk, which stick), so they are asked once, here, and written where the service reads them.
;
; Three rules, and the page is the only place they can be applied:
;
;   1. the destination is a folder. `C:\ProgramData\Kelancare\Backups` is the default, because most clinics here have one machine and one disk and a
;      clinic with no destination has no backups at all;
;   2. a destination on the clinic data's own disk is allowed only with the box ticked, and "the clinic data's disk" is read from the data root
;      rather than assumed to be C:. The sentence says what such a copy survives - a deletion, a
;      bad migration, a corrupted database - and what it does not: the disk failing. The tick is recorded (`BACKUP_TARGET_SAME_DEVICE=1`) and it is
;      what `deploy/backup/target-guard.sh` reads; without it the guard refuses that destination, which is the guard's whole purpose;
;   3. the key media is not on the clinic's own disk and not a network share. The private key is the only thing that opens the backups, and a key kept
;      beside the database it
;      opens is lost on the one day it is needed (`docs/operations/local-backup-keys.md`). The page refuses it rather than warning about it.
;
; Silent installs never see a page. They take the same three answers from the environment - `KELANCARE_BACKUP_TARGET`, `KELANCARE_BACKUP_KEY_DIR` and
; `KELANCARE_BACKUP_SAME_DEVICE` - which is what the Windows lane uses, and a silent run with none of them installs the service with no destination,
; exactly as the screen then says.

!include "nsDialogs.nsh"
!include "WinMessages.nsh"
!include "LogicLib.nsh"

; "The clinic data's own disk" is the drive of the data root, and the data root is not written here a second time: `${CLINIC_ENV}` is
; `<data root>\Configuration\.env` (`installer.nsh`), so the folder two levels up is the one this page compares against. A copy of the path in this
; file would be a second place to change, and the day one of them moved, the page and the service would disagree silently - which is the class of
; failure this whole change is about. `install-host.ps1`'s `-DataRoot` default is the other half of that fact, and it says so at its own definition.

!ifndef BUILD_UNINSTALLER

Var BackupPageDialog
Var BackupTargetField
Var BackupKeyField
Var BackupSameDeviceCheck
Var BackupTarget
Var BackupKeyDir
Var BackupSameDevice
Var BackupError
Var BackupErrorField

!macro BackupPageStrings
  LangString BackupTitle ${LANG_ENGLISH} "Backups"
  LangString BackupTitle ${LANG_ARABIC} "النسخ الاحتياطي"
  LangString BackupSubtitle ${LANG_ENGLISH} "Where the clinic's backups go, and where the key that opens them is kept."
  LangString BackupSubtitle ${LANG_ARABIC} "إلى أين تُحفظ نسخ العيادة الاحتياطية، وأين يُحفظ المفتاح الذي يفتحها."

  LangString BackupIntro ${LANG_ENGLISH} "This setup installs a service that copies the clinic's database and documents every hour, encrypted. Two answers decide where.$\r$\n$\r$\nThe folder is where the copies are written. The key folder is a USB stick or another removable disk: the private key lives there and nowhere else, and without it no copy can be opened - keep a second copy of it somewhere else."
  LangString BackupIntro ${LANG_ARABIC} "هذا التثبيت ينصّب خدمة تنسخ قاعدة بيانات العيادة ومستنداتها كل ساعة، مشفّرة. إجابتان تحدّدان المكان.$\r$\n$\r$\nالمجلد هو مكان كتابة النسخ. ومجلد المفتاح هو ذاكرة قابلة للإزالة أو قرص آخر مثلها: المفتاح الخاص يُحفظ هناك ولا يُحفظ على هذا الجهاز، وبدونه لا تُفتح أي نسخة - واحفظ نسخة ثانية منه في مكان آخر."

  LangString BackupTargetLabel ${LANG_ENGLISH} "Backup folder"
  LangString BackupTargetLabel ${LANG_ARABIC} "مجلد النسخ الاحتياطي"
  LangString BackupKeyLabel ${LANG_ENGLISH} "Key folder (the clinic's USB stick)"
  LangString BackupKeyLabel ${LANG_ARABIC} "مجلد المفتاح على ذاكرة USB"
  LangString BackupBrowse ${LANG_ENGLISH} "Choose..."
  LangString BackupBrowse ${LANG_ARABIC} "اختيار..."
  LangString BackupSameDevice ${LANG_ENGLISH} "This folder is on the same disk as the clinic's data. I understand that a copy there survives a deletion, a wrong change or a corrupted database - and does not survive this disk failing."
  LangString BackupSameDevice ${LANG_ARABIC} "هذا المجلد على القرص نفسه الذي عليه بيانات العيادة. أفهم أن النسخة هناك تحمي من الحذف أو التعديل الخاطئ أو تلف قاعدة البيانات - ولا تحمي من تلف هذا القرص نفسه."
  LangString BackupHint ${LANG_ENGLISH} "Leave both empty to install without backups: the clinic's screen will say so, and they can be set later."
  LangString BackupHint ${LANG_ARABIC} "اترك الحقلين فارغين لتثبيت بلا نسخ احتياطي: ستقول شاشة العيادة ذلك، ويمكن ضبطهما لاحقًا."

  LangString BackupErrOneOnly ${LANG_ENGLISH} "The backup folder and the key folder go together.$\r$\n$\r$\nA destination with no key cannot encrypt anything, and a key with no destination has nothing to open. Fill in both, or leave both empty."
  LangString BackupErrOneOnly ${LANG_ARABIC} "مجلد النسخ ومجلد المفتاح يجب أن يُملأا معًا.$\r$\n$\r$\nوجهة بلا مفتاح لا تُشفّر شيئًا، ومفتاح بلا وجهة لا يفتح شيئًا. املأ الاثنين، أو اترك الاثنين فارغين."
  LangString BackupErrTarget ${LANG_ENGLISH} "The backup folder has to be a full path, like D:\clinic-backup.$\r$\n$\r$\nChoose it with the button beside the box rather than typing it."
  LangString BackupErrTarget ${LANG_ARABIC} "مجلد النسخ يجب أن يكون مسارًا كاملًا، مثل:$\r$\n$\r$\nD:\clinic-backup$\r$\n$\r$\nاختره بالزر المجاور للحقل بدلًا من كتابته."
  LangString BackupErrSameDevice ${LANG_ENGLISH} "The backup folder is on the same disk as the clinic's data.$\r$\n$\r$\nIf that is what you want, tick the box that says what such a copy does and does not protect against. If you have a USB stick or a second disk, choose a folder on it instead."
  LangString BackupErrSameDevice ${LANG_ARABIC} "مجلد النسخ على القرص نفسه الذي عليه بيانات العيادة.$\r$\n$\r$\nإن كان هذا ما تريده، فعلّم المربع الذي يوضّح ما تحميك منه هذه النسخة وما لا تحميك منه. وإن كان لديك قرص قابل للإزالة أو قرص آخر، فاختر مجلدًا عليه."
  LangString BackupErrKeyOnSystem ${LANG_ENGLISH} "The key folder is on the clinic's own disk.$\r$\n$\r$\nThe key that opens the backups must not be lost with the machine it protects. Plug the clinic's USB stick in and choose a folder on it."
  LangString BackupErrKeyOnSystem ${LANG_ARABIC} "مجلد المفتاح على قرص العيادة نفسه.$\r$\n$\r$\nالمفتاح الذي يفتح النسخ يجب ألا يضيع مع الجهاز الذي يحميه. وصّل ذاكرة العيادة القابلة للإزالة واختر مجلدًا عليها."
  LangString BackupErrKeyNetwork ${LANG_ENGLISH} "The key folder is a network share.$\r$\n$\r$\nThe key that opens the backups has to travel with a person, not stay reachable from the machine it protects. Plug the clinic's USB stick in and choose a folder on it."
  LangString BackupErrKeyNetwork ${LANG_ARABIC} "مجلد المفتاح على مشاركة شبكة.$\r$\n$\r$\nالمفتاح الذي يفتح النسخ يجب أن ينتقل مع شخص، لا أن يبقى متاحًا من الجهاز الذي يحميه. وصّل ذاكرة العيادة القابلة للإزالة واختر مجلدًا عليها."
!macroend

!macro BackupHeaderFunction
  Function BackupPageHeader
    !insertmacro MUI_HEADER_TEXT "$(BackupTitle)" "$(BackupSubtitle)"
  FunctionEnd
!macroend

; The drive letter of a path, upper case; `UNC` for `\\server\share`; and an empty string when the path is neither. A network path is an
; absolute path - `backup.sh` writes to it through rclone and `config.ts` hands it to the shell as it is - so it is a destination a clinic may
; legitimately choose. It is simply never the clinic's own disk, and it is never the right place for the private key.
;
; The classic NSIS function shape: `Exch $0` takes the pushed argument, and the second `Exch $0` leaves the result where the caller pops it.
Function GetPathDrive
  Exch $0
  StrCpy $1 ""
  StrLen $2 $0
  ${If} $2 >= 2
    StrCpy $3 $0 2 0
    ${If} $3 == "\\"
      StrCpy $1 "UNC"
    ${Else}
      StrCpy $1 $0 1 0
      StrCpy $3 $0 1 1
      ${If} $3 != ":"
        StrCpy $1 ""
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ${If} $1 == "c"
    StrCpy $1 "C"
  ${ElseIf} $1 == "d"
    StrCpy $1 "D"
  ${ElseIf} $1 == "e"
    StrCpy $1 "E"
  ${ElseIf} $1 == "f"
    StrCpy $1 "F"
  ${ElseIf} $1 == "g"
    StrCpy $1 "G"
  ${ElseIf} $1 == "h"
    StrCpy $1 "H"
  ${EndIf}
  StrCpy $0 $1
  Exch $0
FunctionEnd

; Browse for a folder, starting where the box already points. `nsDialogs::SelectFolderDialog` returns `error` when the person cancels, and the box
; keeps what it had.
Function BrowseBackupTarget
  ${NSD_GetText} $BackupTargetField $0
  nsDialogs::SelectFolderDialog "$(BackupTargetLabel)" "$0"
  Pop $0
  ${If} $0 != "error"
    ${NSD_SetText} $BackupTargetField "$0"
  ${EndIf}
FunctionEnd

Function BrowseBackupKey
  ${NSD_GetText} $BackupKeyField $0
  nsDialogs::SelectFolderDialog "$(BackupKeyLabel)" "$0"
  Pop $0
  ${If} $0 != "error"
    ${NSD_SetText} $BackupKeyField "$0"
  ${EndIf}
FunctionEnd

Var BackupEnvValue
Var BackupEnvHandle

; The value of one key in the installation's `.env`, so an upgrade shows the clinic the destination it already has instead of replacing it with the
; default. `$0` is the key on entry and `$BackupEnvValue` holds the value on exit; a first install has no file yet, which is an empty answer and not
; an error.
Function ReadBackupEnvValue
  StrCpy $BackupEnvValue ""
  ${IfNot} ${FileExists} "${CLINIC_ENV}"
    Return
  ${EndIf}
  ClearErrors
  FileOpen $BackupEnvHandle "${CLINIC_ENV}" r
  ${If} $BackupEnvHandle == ""
    Return
  ${EndIf}
  StrLen $3 $0
  ${Do}
    ClearErrors
    FileRead $BackupEnvHandle $1
    ${If} ${Errors}
      ${ExitDo}
    ${EndIf}
    StrCpy $2 $1 $3
    ${If} $2 == $0
      StrCpy $2 $1 "" $3
      StrCpy $4 $2 1 0
      ${If} $4 == "="
        StrCpy $2 $2 "" 1
      ${EndIf}
      ; The line's terminator, and nothing else: a value with a `\r` on the end is not the path the clinic chose.
      ${Do}
        StrCpy $4 $2 2 -2
        ${If} $4 == "$\r$\n"
          StrCpy $2 $2 -2
        ${Else}
          StrCpy $4 $2 1 -1
          ${If} $4 == "$\r"
          ${OrIf} $4 == "$\n"
            StrCpy $2 $2 -1
          ${Else}
            ${ExitDo}
          ${EndIf}
        ${EndIf}
      ${Loop}
      StrCpy $BackupEnvValue $2
      ${ExitDo}
    ${EndIf}
  ${Loop}
  FileClose $BackupEnvHandle
FunctionEnd

Function BackupTargetChanged
  Pop $0
  ${NSD_Uncheck} $BackupSameDeviceCheck
FunctionEnd

Function BackupPageCreate
  ; T029 (079 WP-06): a workstation names no backup disk - it holds no clinic to back up.
  ${If} $ClinicIsWorkstation == "1"
    Abort
  ${EndIf}
  ; An installation that already has a destination keeps it: this page is shown on an upgrade too, and a default written over the folder a clinic has
  ; been backing up to for a year is the worst thing this page could do. A first install gets the default the product ships with - a folder on this
  ; machine, which is what a clinic with one disk has - and it is a prefill and not a decision: the box below has to be ticked for that folder to be
  ; accepted.
  ${If} $BackupTarget == ""
    StrCpy $0 "BACKUP_TARGET_DIR"
    Call ReadBackupEnvValue
    ${If} $BackupEnvValue != ""
      StrCpy $BackupTarget $BackupEnvValue
      ; Never load the old tick into a field that can be edited for a different directory.
      StrCpy $BackupSameDevice ${BST_UNCHECKED}
    ${Else}
      StrCpy $BackupTarget "C:\ProgramData\Kelancare\Backups"
    ${EndIf}
  ${EndIf}
  ; And the key media the installation already names, as the folder the key file is in.
  ${If} $BackupKeyDir == ""
    StrCpy $0 "RECOVERY_KEY_FILE"
    Call ReadBackupEnvValue
    ${If} $BackupEnvValue != ""
      ${GetParent} "$BackupEnvValue" $BackupKeyDir
    ${EndIf}
  ${EndIf}
  Call BackupPageHeader
  nsDialogs::Create 1018
  Pop $BackupPageDialog
  ${If} $BackupPageDialog == error
    Abort
  ${EndIf}
  ${If} $LANGUAGE == ${LANG_ARABIC}
    nsDialogs::SetRTL 1
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 32u "$(BackupIntro)"
  Pop $0

  ${NSD_CreateLabel} 0 34u 40% 24u "$(BackupTargetLabel)"
  Pop $0
  ${NSD_CreateText} 42% 34u 42% 13u "$BackupTarget"
  Pop $BackupTargetField
  ${NSD_CreateButton} 86% 34u 14% 13u "$(BackupBrowse)"
  Pop $0
  ${NSD_OnClick} $0 BrowseBackupTarget

  ${NSD_CreateCheckbox} 0 60u 100% 24u "$(BackupSameDevice)"
  Pop $BackupSameDeviceCheck
  ${If} $BackupSameDevice == "1"
    ${NSD_Check} $BackupSameDeviceCheck
  ${EndIf}

  ${NSD_OnChange} $BackupTargetField BackupTargetChanged

  ${NSD_CreateLabel} 0 86u 40% 24u "$(BackupKeyLabel)"
  Pop $0
  ${NSD_CreateText} 42% 86u 42% 13u "$BackupKeyDir"
  Pop $BackupKeyField
  ${NSD_CreateButton} 86% 86u 14% 13u "$(BackupBrowse)"
  Pop $0
  ${NSD_OnClick} $0 BrowseBackupKey

  ${NSD_CreateLabel} 0 112u 100% 20u "$(BackupHint)"
  Pop $0

  nsDialogs::Show
FunctionEnd

Function BackupPageLeave
  ${NSD_GetText} $BackupTargetField $BackupTarget
  ${NSD_GetText} $BackupKeyField $BackupKeyDir
  ${NSD_GetState} $BackupSameDeviceCheck $BackupSameDevice
  StrCpy $BackupError ""
  StrCpy $BackupErrorField ""

  ; A prefill from the original installer is not a new decision. Clinic Data may have applied a newer target in Recovery\config.json.
  StrCpy $0 "BACKUP_TARGET_DIR"
  Call ReadBackupEnvValue
  ${If} $BackupEnvValue != ""
  ${AndIf} $BackupTarget == $BackupEnvValue
    StrCpy $BackupTarget ""
    StrCpy $BackupKeyDir ""
    StrCpy $BackupSameDevice ${BST_UNCHECKED}
    Return
  ${EndIf}

  ; A destination and a key, or neither. One without the other is the state this page exists to prevent: a screen that shows a destination and a
  ; service that cannot encrypt to it.
  ${If} $BackupTarget == ""
  ${AndIf} $BackupKeyDir != ""
    StrCpy $BackupErrorField "the key folder"
    StrCpy $BackupError "$(BackupErrOneOnly)"
  ${ElseIf} $BackupTarget != ""
  ${AndIf} $BackupKeyDir == ""
    StrCpy $BackupErrorField "the backup folder"
    StrCpy $BackupError "$(BackupErrOneOnly)"
  ${EndIf}

  ; A full path: a drive letter and a colon, or a network share. A relative path has no working directory the service could mean.
  ${If} $BackupError == ""
  ${AndIf} $BackupTarget != ""
    Push $BackupTarget
    Call GetPathDrive
    Pop $0
    ${If} $0 == ""
      StrCpy $BackupErrorField "the backup folder"
      StrCpy $BackupError "$(BackupErrTarget)"
    ${ElseIf} $0 != "UNC"
      ; The disk the clinic's data is on, from `${CLINIC_ENV}` rather than assumed to be C:. A machine whose data root is elsewhere would otherwise have
      ; a same-disk destination accepted here and refused by the guard on every run - a failure that looks configured.
      ${GetParent} "${CLINIC_ENV}" $2
      ${GetParent} "$2" $3
      Push "$3"
      Call GetPathDrive
      Pop $1
      ${If} $0 == $1
      ${AndIf} $BackupSameDevice != ${BST_CHECKED}
        StrCpy $BackupErrorField "the backup folder"
        StrCpy $BackupError "$(BackupErrSameDevice)"
      ${EndIf}
    ${EndIf}
  ${EndIf}

  ; The key, on a disk that is not the clinic's. No tick for this one: a key on the machine is a key lost with the machine.
  ${If} $BackupError == ""
  ${AndIf} $BackupKeyDir != ""
    Push $BackupKeyDir
    Call GetPathDrive
    Pop $0
    ${If} $0 == ""
      StrCpy $BackupErrorField "the key folder"
      StrCpy $BackupError "$(BackupErrTarget)"
    ${ElseIf} $0 == "UNC"
      ; A share this machine can reach is a key this machine can read, and the point of the media is that it leaves the building with the person who
      ; holds it.
      StrCpy $BackupErrorField "the key folder"
      StrCpy $BackupError "$(BackupErrKeyNetwork)"
    ${Else}
      ${GetParent} "${CLINIC_ENV}" $2
      ${GetParent} "$2" $3
      Push "$3"
      Call GetPathDrive
      Pop $1
      ${If} $0 == $1
        StrCpy $BackupErrorField "the key folder"
        StrCpy $BackupError "$(BackupErrKeyOnSystem)"
      ${EndIf}
    ${EndIf}
  ${EndIf}

  ${If} $BackupError != ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "$BackupError"
    Abort
  ${EndIf}

  ; The two paths, in UTF-16 files, for the reason the install folder and the clinic's answers travel in files: a path can carry Arabic, and a command
  ; line crosses the console's code page on its way to the script that uses it.
  Delete "$TEMP\kelancare-backup-target.txt"
  Delete "$TEMP\kelancare-backup-key.txt"
  ${If} $BackupTarget != ""
    FileOpen $0 "$TEMP\kelancare-backup-target.txt" w
    FileWriteByte $0 0xFF
    FileWriteByte $0 0xFE
    FileWriteUTF16LE $0 "$BackupTarget"
    FileClose $0
  ${EndIf}
  ${If} $BackupKeyDir != ""
    FileOpen $0 "$TEMP\kelancare-backup-key.txt" w
    FileWriteByte $0 0xFF
    FileWriteByte $0 0xFE
    FileWriteUTF16LE $0 "$BackupKeyDir"
    FileClose $0
  ${EndIf}
FunctionEnd

!endif
