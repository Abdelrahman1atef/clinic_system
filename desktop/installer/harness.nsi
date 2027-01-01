; 079 (#153): a script whose only job is to compile the real `installer.nsh` and `clinic-page.nsh` without building anything, on a machine that is not
; Windows.
;
; It exists because a compile check that differs from the build is not a check. Two things made the first version of the wizard's page fail in the build
; and compile everywhere else, and this file reproduces both:
;
; 1. The compiler. electron-builder downloads NSIS 3.0.4.1 (its own default, from the URL its nsisOptions names), whose StrFunc has no `${Using:}`
;    form - while 3.06.1, which a developer is likely to have, does. The job that runs this downloads the same 3.0.4.1.
; 2. The order. electron-builder's generated script includes a custom include at the top, *before* `!include "MUI2.nsh"`, so nothing in the page may
;    use a macro MUI2 defines at the point it is written - `MUI_HEADER_TEXT` is one. A harness that includes MUI2 first cannot see that, so this one
;    includes the custom include first, exactly as the build does.
;
; And it compiles twice, because electron-builder does: once with `BUILD_UNINSTALLER` to produce the uninstaller, once without to produce the setup.
Unicode true
!addincludedir "${__FILEDIR__}"

Name "Kelan Care installer compile check"
OutFile "${__FILEDIR__}\compile-check.exe"
InstallDir "$TEMP\kelancare-compile-check"

!include "installer.nsh"
!include "MUI2.nsh"

!ifdef BUILD_UNINSTALLER
  ; The pass that writes the uninstaller: its own pages, and none of the installer's.
  ; The real page, inserted the way electron-builder inserts it. `MUI_UNPAGE_WELCOME` here instead was the harness skipping the one page that had never
  ; been compiled: a page defined under `BUILD_UNINSTALLER` and referenced only from a macro nothing expanded is a page no compiler has read.
  !ifmacrodef customUnWelcomePage
    !insertmacro customUnWelcomePage
  !else
    !insertmacro MUI_UNPAGE_WELCOME
  !endif
  !insertmacro MUI_UNPAGE_INSTFILES
  ; 079 (#592): the two languages the build loads (`installerLanguages` in `desktop/package.json`), and the macro that declares every word this setup
  ; says. `customHeader` is expanded here for the same reason electron-builder expands it in `installer.nsi`: after `addLangs`, before `.onInit`.
  !insertmacro MUI_LANGUAGE "English"
  !insertmacro MUI_LANGUAGE "Arabic"
  !insertmacro customHeader

  ; #912: the uninstaller reads the language the setup was answered in (`customUnInit`), and electron-builder's own script wires that up in
  ; `un.onInit`. Without it here the uninstaller fell back to the first language loaded - English - so an Arabic arm's uninstaller came up in
  ; English and the photograph was of the wrong language while being the right page.
  Function un.onInit
    !insertmacro customUnInit
  FunctionEnd

  Section "Install"
    WriteUninstaller "${__FILEDIR__}\compile-check-uninstaller.exe"
  SectionEnd

  ; The uninstall itself, which electron-builder compiles in this pass only (`installer.nsi` includes `uninstaller.nsh` under `BUILD_UNINSTALLER`).
  Section "Uninstall"
    !insertmacro customUnInstall
  SectionEnd
!else
  ; 079 (#393): the folder question, in the place electron-builder puts it - `assistedInstaller.nsh` inserts this page under exactly this define and
  ; nowhere else. The harness had the build's gap as well as the build: it went from the welcome page straight to the clinic's own page, so it
  ; compiled happily on a setup that never asks where to install. `installer.nsh` now refuses to compile without the define, so this block is the
  ; page compiled, in the order the clinic sees it: welcome, folder, clinic details, install, finish.
  ; #912: the page under the camera, first, and the rest of the wizard out of the way. A wizard cannot be driven past a page it will not leave
  ; from a session with nobody in front of it - the clinic page refuses every click there, for reasons that are the session's and not the
  ; page's - so the photography job builds a harness whose first page is the one being photographed. `backup` is the only page this needs:
  ; it is the one whose label the owner photographed.
  !ifdef CAPTURE_ONE_PAGE
    Page custom BackupPageCreate BackupPageLeave
    ; All three, not only the backup page's: `installer.nsh` compiles every page file whatever pages are inserted, and each page's create
    ; function calls its own header function, so a page left out of the wizard is still a function this pass has to find.
    !insertmacro ClinicHeaderFunction
    !insertmacro SpecialtyHeaderFunction
    !insertmacro BackupHeaderFunction
  !else
    !ifdef CAPTURE_JOIN_PAGE
      ; T029 (079 WP-06): the two pages that decide what this machine is, and nothing else, so a capture can walk from the question to the answer.
      ; The second one aborts unless the workstation answer was chosen, which is the property the walk photographs: a machine that holds the clinic
      ; goes from the question straight to the install, and the address and code are on a page it never reaches.
      Page custom JoinPageCreate JoinPageLeave
      Page custom JoinDetailsPageCreate JoinDetailsPageLeave
      !insertmacro ClinicHeaderFunction
      !insertmacro SpecialtyHeaderFunction
      !insertmacro BackupHeaderFunction
    !else
      !insertmacro MUI_PAGE_WELCOME
      !ifdef allowToChangeInstallationDirectory
        !insertmacro MUI_PAGE_DIRECTORY
      !endif
      !insertmacro customPageAfterChangeDir
    !endif
  !endif
  !insertmacro MUI_PAGE_INSTFILES
  !insertmacro MUI_LANGUAGE "English"
  !insertmacro MUI_LANGUAGE "Arabic"
  !insertmacro customHeader

  ; 079 (#592): the question the real setup asks before it draws anything. electron-builder's generated `.onInit` opens with
  ; `!insertmacro MUI_LANGDLL_DISPLAY` when `nsis.displayLanguageSelector` is set, so the harness asks it too - otherwise the pictures are of a
  ; wizard the owner never sees, and the one window that comes before every page is the only one no job has ever looked at. It is written after
  ; `customHeader` because the macro reads the two title strings that header defines, and after `MUI_LANGUAGE`, which is the order the generated
  ; script uses: `addLangs`, `customHeader`, `.onInit`. Writing `$LANGUAGE` by hand under a define, which is what this replaced, proved the pages
  ; but not the question that comes before them.
  Function .onInit
    !insertmacro MUI_LANGDLL_DISPLAY
    !insertmacro customInit
  FunctionEnd

  Section "Install"
    ; The real setup writes the uninstaller it ships, which is also what makes the uninstall section below valid.
    WriteUninstaller "${__FILEDIR__}\compile-check-uninstaller.exe"
    ; #912: the page alone installs nothing. Without this, a run that clicks past the last page would install a whole clinic on the runner -
    ; the compile job never noticed because it compiles this file and never runs it. Both capture shapes are exempt, because both are a page under
    ; the camera rather than a setup: `CAPTURE_JOIN_PAGE` reached the install section with this guard open would install a clinic on the runner.
    !ifndef CAPTURE_ONE_PAGE
      !ifndef CAPTURE_JOIN_PAGE
        !insertmacro customInstall
      !endif
    !endif
  SectionEnd
!endif

; This pass writes the uninstaller and never contains one: electron-builder compiles the uninstall section in the other pass and embeds the result.
; `WriteUninstaller` needs a section to point at, so this is an empty one, and the uninstall macro is deliberately not expanded here - which is exactly
; the difference that let the uninstaller's page go uncompiled.
Section "Uninstall"
SectionEnd
