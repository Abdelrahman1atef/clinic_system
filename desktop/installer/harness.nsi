; 079 (#153): a script whose only job is to compile the real `installer.nsh` and `clinic-page.nsh` without building anything, on a machine that is not
; Windows.
;
; It exists because a compile check that uses a different compiler than the build is not a check. The first version of the wizard's page was written
; against NSIS 3.06.1's StrFunc (`${Using:StrFunc} StrLoc`) and compiled perfectly on a developer's machine - while the build failed with
; `Invalid command: "${Using:StrFunc}"`, because electron-builder downloads NSIS 3.0.4.1 and that StrFunc has no such form. So the CI job that runs
; this compiles it with the compiler electron-builder downloads, from the same URL its own documentation names
; (app-builder-lib's nsisOptions: nsis-3.0.4.1, and its note says the 3.0.4.2 bundle is known-broken).
;
; Nothing here runs: no section does any work that matters, and the pages are declared only because the macros that add them have to be compiled.
Unicode true
!include "MUI2.nsh"
!addincludedir "${__FILEDIR__}"

Name "Kelan Care installer compile check"
OutFile "compile-check.exe"
InstallDir "$TEMP\kelancare-compile-check"

!include "installer.nsh"

Function .onInit
  !insertmacro customInit
FunctionEnd

!insertmacro MUI_PAGE_WELCOME
!insertmacro customPageAfterChangeDir
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  !insertmacro customInstall
SectionEnd

Section "Uninstall"
  !insertmacro customUnInstall
SectionEnd
