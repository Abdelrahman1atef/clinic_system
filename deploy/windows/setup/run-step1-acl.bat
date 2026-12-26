@echo off
rem -------------------------------------------------------------------------------------------------------------------------------
rem Step 1 of the clinic's Windows installation - the tree, and the permissions on the directories its services share - run on THIS
rem machine from the repository, without building or running the setup. It reads the permissions back afterwards and prints them, so
rem the answer is the ACL rather than an exit code.
rem
rem It needs an administrator for the real folders. C:\Program Files\KelanCare and C:\ProgramData\Kelancare belong to Administrators
rem and SYSTEM, and Windows refuses a permission change on them to a process without an elevated token. Right-click this file and
rem choose "Run as administrator".
rem
rem To see the same read-back without one, point it at a folder you own:
rem   run-step1-acl.bat -DataRoot "%TEMP%\kelancare-acl" -InstallRoot "%TEMP%\kelancare-acl\Host"
rem
rem Exit codes: 0 the permissions read back as the set asks; 1 the step failed and said which path and principal; 3 not elevated, and
rem asked to write the real folders. The parameters are the ones in run-step1-acl.ps1: -InstallRoot, -DataRoot, -ApiAccounts,
rem -RecoveryAccounts, -ApiServiceNames, -RecoveryServiceNames, -GatewayServiceNames.
rem -------------------------------------------------------------------------------------------------------------------------------
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-step1-acl.ps1" %*
exit /b %ERRORLEVEL%
