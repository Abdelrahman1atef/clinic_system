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
  Section "Install"
    WriteUninstaller "${__FILEDIR__}\compile-check-uninstaller.exe"
  SectionEnd

  ; The uninstall itself, which electron-builder compiles in this pass only (`installer.nsi` includes `uninstaller.nsh` under `BUILD_UNINSTALLER`).
  Section "Uninstall"
    !insertmacro customUnInstall
  SectionEnd
!else
  Function .onInit
    !insertmacro customInit
  FunctionEnd

  !insertmacro MUI_PAGE_WELCOME
  ; 079 (#393): the folder question, in the place electron-builder puts it - `assistedInstaller.nsh` inserts this page under exactly this define and
  ; nowhere else. The harness had the build's gap as well as the build: it went from the welcome page straight to the clinic's own page, so it
  ; compiled happily on a setup that never asks where to install. `installer.nsh` now refuses to compile without the define, so this block is the
  ; page compiled, in the order the clinic sees it: welcome, folder, clinic details, install, finish.
  !ifdef allowToChangeInstallationDirectory
    !insertmacro MUI_PAGE_DIRECTORY
  !endif
  !insertmacro customPageAfterChangeDir
  !insertmacro MUI_PAGE_INSTFILES
  !insertmacro MUI_LANGUAGE "English"
  !insertmacro MUI_LANGUAGE "Arabic"
  !insertmacro customHeader

  Section "Install"
    ; The real setup writes the uninstaller it ships, which is also what makes the uninstall section below valid.
    WriteUninstaller "${__FILEDIR__}\compile-check-uninstaller.exe"
    !insertmacro customInstall
  SectionEnd
!endif

; This pass writes the uninstaller and never contains one: electron-builder compiles the uninstall section in the other pass and embeds the result.
; `WriteUninstaller` needs a section to point at, so this is an empty one, and the uninstall macro is deliberately not expanded here - which is exactly
; the difference that let the uninstaller's page go uncompiled.
Section "Uninstall"
SectionEnd
