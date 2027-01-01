#Requires -Version 5.1
<#
.SYNOPSIS
  The check that decides whether the clinic's processes are running the installation's latest settings, and the order in the two scripts that makes
  it pass - driven here so that moving either back fails a case rather than a clinic.

.DESCRIPTION
  079. The defect this guards is an ordering one, so the cases are ordering ones:

    1. a process started after the settings were written is current;
    2. a process started before them is stale - the state the reported machine was in;
    3. a start in the same second as the write is current, because a tie is not an ordering;
    4. `install-host.ps1` restarts both services and then runs this check, and it exits non-zero when the check fails;
    5. `native-stack.ps1` writes `LOCAL_CA_ROOT` before the first service start. This is the case that would have caught the defect: the key was
       written in step 9, after step 8 had started the API and the worker, and every lane passed.

  Case 4 and case 5 read the scripts as text. That is deliberate: the property is "the line comes before that line", which no runtime case can
  express without a Windows machine that installs itself twice.

  Exits 0 when every case holds, 1 otherwise.
#>
param(
  [string]$Check = '',
  [string]$InstallHost = '',
  [string]$NativeStack = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($Check -eq '') { $Check = Join-Path $PSScriptRoot 'assert-live-settings.ps1' }
if ($InstallHost -eq '') { $InstallHost = Join-Path $PSScriptRoot 'install-host.ps1' }
if ($NativeStack -eq '') { $NativeStack = Join-Path $PSScriptRoot '..\native\native-stack.ps1' }
foreach ($file in @($Check, $InstallHost, $NativeStack)) {
  if (-not (Test-Path -LiteralPath $file)) { Write-Host ('no ' + $file); exit 1 }
}
. $Check

$script:failures = 0
function Check([string]$Name, [bool]$Ok, [string]$Detail = '') {
  if ($Ok) { Write-Host ('ok    ' + $Name) }
  else { $script:failures++; Write-Host ('FAIL  ' + $Name + '  ' + $Detail) }
}

# 1-3: the comparison itself.
$written = Get-Date '2027-01-01T10:00:00'
Check 'a process started after the settings were written is current' ((Get-SettingsVerdict -SettingsWrittenAt $written -ProcessStartedAt $written.AddSeconds(30)) -eq 'current')
Check 'a process started before the settings were written is stale' ((Get-SettingsVerdict -SettingsWrittenAt $written -ProcessStartedAt $written.AddSeconds(-1)) -eq 'stale')
Check 'a start in the same second as the write is current, not stale' ((Get-SettingsVerdict -SettingsWrittenAt $written -ProcessStartedAt $written) -eq 'current')

# 4: the installation asks the question, and answers it by stopping.
$install = [System.IO.File]::ReadAllText($InstallHost)
Check 'install-host runs the check that the clinic loaded its settings' ($install -match 'assert-live-settings\.ps1')
Check 'install-host restarts clinic-api and clinic-worker, so the settings reach the running processes' (($install -match "'clinic-api', 'clinic-worker'") -and ($install -match 'Restart-Service'))
Check 'install-host stops with its own code when the clinic is running older settings' ($install -match 'exit 15')
# The call site, not the first mention of the file's name: `install-host.ps1` also names it in the payload's required-files list, which is at the top
# of the script - so an index of the first occurrence said the check ran before the restart, which is the opposite of what the file does and the
# opposite of what has to be true.
$restartAt = $install.IndexOf('Restart-Service')
$checkAt = $install.IndexOf('$liveCheck = Join-Path')
Check 'the restart comes before the check, so the check asks about the clinic this run produced' (($restartAt -gt 0) -and ($checkAt -gt $restartAt)) ('restart at ' + $restartAt + ', the check is prepared at ' + $checkAt)

# 5: the key is written before the services that read it start. The defect was the other way round: step 9 wrote it after step 8 started them.
$native = [System.IO.File]::ReadAllText($NativeStack)
$keyAt = $native.IndexOf("Key 'LOCAL_CA_ROOT'")
# Single quotes: in a double-quoted string PowerShell would interpolate `$service.Name`, and this file runs under `Set-StrictMode -Version Latest`, so
# the whole case died on an unset variable instead of reporting a finding.
$firstStartAt = $native.IndexOf('-ArgList @(''start'', $service.Name)')
Check 'native-stack writes LOCAL_CA_ROOT at all' ($keyAt -gt 0)
Check 'native-stack starts the services at all' ($firstStartAt -gt 0)
Check 'native-stack writes LOCAL_CA_ROOT before it starts any service' (($keyAt -gt 0) -and ($firstStartAt -gt 0) -and ($keyAt -lt $firstStartAt))

# 7: how the names arrive. `powershell -File ... -Services clinic-api,clinic-worker` hands the script ONE string with a comma in it - PowerShell
# does not build an array after `-File` - and that is how a clinic that had just been restarted correctly failed its own readiness check, because the
# SCM was asked about a service called `clinic-api,clinic-worker`.
$joined = Resolve-ServiceNames -Names @('clinic-api,clinic-worker')
Check 'a comma-joined list is two services, not one name with a comma in it' (($joined.Count -eq 2) -and ($joined[0] -eq 'clinic-api') -and ($joined[1] -eq 'clinic-worker')) ($joined -join ' | ')
$spaced = Resolve-ServiceNames -Names @(' clinic-api , clinic-worker ', '')
Check 'spaces and an empty entry are not services either' (($spaced.Count -eq 2) -and ($spaced[0] -eq 'clinic-api') -and ($spaced[1] -eq 'clinic-worker')) ($spaced -join ' | ')
$already = Resolve-ServiceNames -Names @('clinic-api', 'clinic-worker')
Check 'a list of two is left as two' ($already.Count -eq 2) ($already -join ' | ')
$none = @(Resolve-ServiceNames -Names @('', ' , '))
Check 'nothing at all resolves to nothing, which the check refuses rather than passing' ($none.Count -eq 0) ('count ' + $none.Count + ': ' + ($none -join ' | '))

# 8: and the guard itself, end to end. The unit case above would pass with the function fixed and the guard still crashing on `$null.Count` - and the
# guard is the half that runs on a real installation.
$empty = Join-Path ([System.IO.Path]::GetTempPath()) ('kelancare-live-' + [guid]::NewGuid().ToString('n') + '.env')
[System.IO.File]::WriteAllText($empty, "PORT=3000`r`n", (New-Object System.Text.UTF8Encoding($false)))
try {
  $refused = Invoke-LiveSettingsCheck -EnvFile $empty -Services @() -ReadyUrl '' -TimeoutSeconds 1
  Check 'a check given no service at all refuses, rather than crashing on an empty array' ($refused -eq 2) ('exit ' + $refused)
  $commaOnly = Invoke-LiveSettingsCheck -EnvFile $empty -Services @(',') -ReadyUrl '' -TimeoutSeconds 1
  Check 'a name that is only a comma is no name either' ($commaOnly -eq 2) ('exit ' + $commaOnly)
}
finally { Remove-Item -LiteralPath $empty -Force -ErrorAction SilentlyContinue }

# 6: a machine with no such service is answered as one, not as current. This is the case that proves the check can fail on a real machine.
$temp = Join-Path ([System.IO.Path]::GetTempPath()) ('kelancare-live-' + [guid]::NewGuid().ToString('n') + '.env')
[System.IO.File]::WriteAllText($temp, "PORT=3000`r`n", (New-Object System.Text.UTF8Encoding($false)))
try {
  $verdict = Invoke-LiveSettingsCheck -EnvFile $temp -Services @('kelancare-no-such-service') -ReadyUrl '' -TimeoutSeconds 1
  Check 'a service that is not on the machine is refused, not assumed current' ($verdict -eq 2)
  $missing = Invoke-LiveSettingsCheck -EnvFile ($temp + '.absent') -Services @('clinic-api') -ReadyUrl '' -TimeoutSeconds 1
  Check 'a settings file that is not there is refused' ($missing -eq 1)
}
finally { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }

if ($script:failures -gt 0) { Write-Host ($script:failures.ToString() + ' case(s) failed'); exit 1 }
Write-Host 'every case holds'
exit 0
