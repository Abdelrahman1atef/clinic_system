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
  !insertmacro MUI_UNPAGE_WELCOME
  !insertmacro MUI_UNPAGE_INSTFILES
  !insertmacro MUI_LANGUAGE "English"
  Section "Install"
    WriteUninstaller "${__FILEDIR__}\compile-check-uninstaller.exe"
  SectionEnd
!else
  Function .onInit
    !insertmacro customInit
  FunctionEnd

  !insertmacro MUI_PAGE_WELCOME
  !insertmacro customPageAfterChangeDir
  !insertmacro MUI_PAGE_INSTFILES
  !insertmacro MUI_LANGUAGE "English"

  Section "Install"
    ; The real setup writes the uninstaller it ships, which is also what makes the uninstall section below valid.
    WriteUninstaller "${__FILEDIR__}\compile-check-uninstaller.exe"
    !insertmacro customInstall
  SectionEnd
!endif

Section "Uninstall"
  !insertmacro customUnInstall
SectionEnd
