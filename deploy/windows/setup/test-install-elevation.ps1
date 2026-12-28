#Requires -Version 5.1
<#
.SYNOPSIS
  The two entry points that are not the setup refuse to install without an administrator's token, before anything is created.

.DESCRIPTION
  079 (#741 follow-up). The setup refuses in its own `customInit` (#741, `RequireSetupElevation` in `desktop\installer\installer.nsh`, the localised
  box, error level 5). `install-host.ps1` - the payload's documented path, "from the payload directory, in an elevated PowerShell" - and
  `native-stack.ps1` did not: a person who ran either from a normal shell watched step 1 create the tree and then fail on a permission, with the
  reason in a log. This is the case for the check that fixes that, and it asserts three things rather than one:

    1. the refusal is the same one for both entry points: `-Elevated $false` leaves with **14** and prints the sentence that names the click;
    2. the acceptance is silent: `-Elevated $true` returns true and writes nothing;
    3. **the call comes before every write in both files**, by line number - a refusal that ran after the tree was created would be the
       half-applied state wearing a different hat, which is the other half of what this change is for.

  It runs the refusal in a child process because the refusal's whole answer is its exit code, and a function that calls `exit` cannot be asked in
  this one.

  Exits 0 when every case holds, 1 otherwise.
#>
param(
  [string]$NativeStack = '',
  [string]$InstallHost = '',
  [string]$CheckScript = ''
)

$ErrorActionPreference = 'Stop'
if ($CheckScript -eq '') { $CheckScript = Join-Path $PSScriptRoot '..\native\assert-install-elevation.ps1' }
if ($NativeStack -eq '') { $NativeStack = Join-Path $PSScriptRoot '..\native\native-stack.ps1' }
if ($InstallHost -eq '') { $InstallHost = Join-Path $PSScriptRoot 'install-host.ps1' }

$script:failures = 0
function Say([string]$Text) { Write-Host $Text }
function Check {
  param([string]$Name, [bool]$Condition, [string]$Detail = '')
  if ($Condition) {
    Say ('  PASS  ' + $Name)
  }
  else {
    $script:failures = $script:failures + 1
    Say ('  FAIL  ' + $Name + $(if ($Detail -ne '') { ' - ' + $Detail } else { '' }))
  }
}

$hostExe = (Get-Process -Id $PID).Path

# 1 and 2 - the refusal and the acceptance, in a child process, with the token read answered rather than taken. Written to a file and run with
# `-File`, not passed as a `-Command` string: the first version built one, and on the lane the multiword `-EntryPoint "the probe"` arrived at the
# function with nothing in it - the sentence read `not elevated: the installs Windows services` - so the case failed on a quoting accident in the
# test while the refusal itself was right. A file has no second layer of quoting to lose an argument in.
$probe = Join-Path ([System.IO.Path]::GetTempPath()) ('elevation-probe-' + [guid]::NewGuid().ToString('n'))
$refuseProbe = $probe + '-refuse.ps1'
$acceptProbe = $probe + '-accept.ps1'
$hostExe = (Get-Process -Id $PID).Path
try {
  @(
    ('. ' + "'" + $CheckScript + "'")
    'Assert-InstallElevation -EntryPoint ''the probe'' -Elevated $false'
  ) | Set-Content -LiteralPath $refuseProbe -Encoding ASCII
  @(
    ('. ' + "'" + $CheckScript + "'")
    '$answer = Assert-InstallElevation -EntryPoint ''the probe'' -Elevated $true'
    'if ($answer -ne $true) { exit 1 }'
  ) | Set-Content -LiteralPath $acceptProbe -Encoding ASCII
  $refused = & $hostExe -NoProfile -ExecutionPolicy Bypass -File $refuseProbe 2>&1
  $refusalCode = $LASTEXITCODE
  $refusalText = (@($refused) -join "`n")
  Check 'the refusal leaves with 14' ($refusalCode -eq 14) ('exit ' + $refusalCode + ': ' + $refusalText)
  Check 'the refusal says what to do' ($refusalText -match 'Run as administrator') $refusalText
  Check 'the refusal says nothing was changed' ($refusalText -match 'Nothing has been created or changed') $refusalText
  Check 'the refusal names the entry point it was asked about' ($refusalText -match 'the probe') $refusalText
  Check 'the refusal created nothing' (-not (Test-Path -LiteralPath $probe)) $probe

  $accepted = & $hostExe -NoProfile -ExecutionPolicy Bypass -File $acceptProbe 2>&1
  $acceptCode = $LASTEXITCODE
  Check 'an elevated run is accepted silently' (($acceptCode -eq 0) -and ((@($accepted) -join "`n").Trim() -eq '')) ('exit ' + $acceptCode + ': ' + (@($accepted) -join ' '))
}
finally {
  foreach ($leftover in @($refuseProbe, $acceptProbe)) {
    if (Test-Path -LiteralPath $leftover) { Remove-Item -LiteralPath $leftover -Force }
  }
}

# 3 - the call comes before every write, in both files. By the AST and at script scope: a `New-Item` inside a helper is not a write this run
# performs before the check, and a text scan cannot tell the two apart - the first version of this case matched `function Set-DirectoryAcl` and the
# `New-Item` in a copy helper, both above the call, so it would have judged the wrong lines.
$writeNames = @('New-Item', 'Copy-Item', 'Expand-Archive', 'Set-DirectoryAcl', 'Set-InstanceDirectoryAcl')
function Get-ScopeCommandLine {
  param([string]$Path, [string[]]$Names)
  $tokens = $null
  $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile($Path, [ref]$tokens, [ref]$errors)
  if ($errors.Count -gt 0) { return -1 }
  $functions = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true))
  $commands = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] }, $true))
  foreach ($command in $commands) {
    $name = $command.GetCommandName()
    if ($null -eq $name -or ($Names -notcontains $name)) { continue }
    $inside = $false
    foreach ($function in $functions) {
      if (($command.Extent.StartOffset -ge $function.Extent.StartOffset) -and ($command.Extent.EndOffset -le $function.Extent.EndOffset)) { $inside = $true; break }
    }
    if (-not $inside) { return $command.Extent.StartLineNumber }
  }
  return -1
}

foreach ($pair in @(@('native-stack.ps1', $NativeStack), @('install-host.ps1', $InstallHost))) {
  $name = $pair[0]
  $path = $pair[1]
  $call = Get-ScopeCommandLine -Path $path -Names @('Assert-InstallElevation')
  $write = Get-ScopeCommandLine -Path $path -Names $writeNames
  Check ($name + ' calls the check') ($call -gt 0) ('no call in ' + $path)
  Check ($name + ' calls it before its first write') (($call -gt 0) -and ($write -gt 0) -and ($call -lt $write)) ('call at ' + $call + ', first write at ' + $write)
}

# 3b - the data root names no user. Read by the AST rather than by grepping the file, because the comment above the line names `$env:USERNAME` while
# explaining why it is gone: a text search would match the explanation and report the defect it is describing. The grant this case is about is the one
# `Set-DirectoryAcl -Path $DataRoot` carries, and it has to be Administrators and SYSTEM and nothing that names an account.
$tokens = $null
$parseErrors = $null
$stackAst = [System.Management.Automation.Language.Parser]::ParseFile($NativeStack, [ref]$tokens, [ref]$parseErrors)
$rootGrant = $null
foreach ($command in @($stackAst.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] }, $true))) {
  if ($command.GetCommandName() -ne 'Set-DirectoryAcl') { continue }
  $text = $command.Extent.Text
  if ($text -notmatch '-Path\s+\$DataRoot\b') { continue }
  $rootGrant = $text
  break
}
Check 'the data root has a grant of its own' ($null -ne $rootGrant) ('no Set-DirectoryAcl -Path $DataRoot in ' + $NativeStack)
if ($null -ne $rootGrant) {
  Check 'and it grants Administrators' ($rootGrant.Contains('$ADMINS')) $rootGrant
  Check 'and it grants SYSTEM' ($rootGrant.Contains('$SYSTEM')) $rootGrant
  Check 'and it names no account that could be a person' ((-not $rootGrant.Contains('$installerAccount')) -and (-not $rootGrant.Contains('$env:USERNAME')) -and (-not $rootGrant.Contains('$installerName'))) $rootGrant
}

# 4 - the payload, started the way a person starts it from a normal shell. The runner's account is an administrator, so `runas /trustlevel:0x20000` is
# what takes the administrator group out of the token; that is the state this whole change exists for, and it is the one the function above cannot
# enter from inside the process. `runas` neither waits nor carries an exit code back, so the child writes its own under another name first - a file
# that is there is a file that is finished (`test-reset-admin.ps1:287` runs the reset tool the same way).
#
# Both halves are asserted, and the second is the one that matters: a refusal that leaves a tree behind is the half-applied state in a different hat.
# The roots are scratch paths, so a payload that ignored the check would fail here rather than change the machine the lane runs on.
if ($env:OS -ne 'Windows_NT') {
  Say '  SKIP  a payload run without administrator rights needs Windows, and this is not it'
}
else {
  $scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('elevation-' + [guid]::NewGuid().ToString('n'))
  $plainRoot = Join-Path $scratch 'plain-run'
  $null = New-Item -ItemType Directory -Path $plainRoot -Force
  $plainInstall = Join-Path $scratch 'Program Files\KelanCare'
  $plainData = Join-Path $scratch 'ProgramData\Kelancare'
  @(
    '@echo off'
    ('powershell -NoProfile -ExecutionPolicy Bypass -File "' + $NativeStack + '" -InstallRoot "' + $plainInstall + '" -DataRoot "' + $plainData + '" > "' + $plainRoot + '\said.txt" 2>&1')
    ('>"' + $plainRoot + '\code.tmp" echo %ERRORLEVEL%')
    ('move /y "' + $plainRoot + '\code.tmp" "' + $plainRoot + '\code.txt" >nul')
  ) | Set-Content -LiteralPath (Join-Path $plainRoot 'run.cmd') -Encoding ASCII
  $null = & runas.exe /trustlevel:0x20000 ('cmd.exe /c \"' + $plainRoot + '\run.cmd\"')
  $deadline = (Get-Date).AddSeconds(120)
  while (-not (Test-Path -LiteralPath (Join-Path $plainRoot 'code.txt')) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 200 }
  $plainCode = 'no answer in 120 seconds'
  $plainSaid = ''
  if (Test-Path -LiteralPath (Join-Path $plainRoot 'code.txt')) {
    $plainCode = (Get-Content -LiteralPath (Join-Path $plainRoot 'code.txt') -Raw).Trim()
    $plainSaid = [string](Get-Content -LiteralPath (Join-Path $plainRoot 'said.txt') -Raw)
  }
  Write-Host $plainSaid
  Check 'the payload run from a normal shell leaves with 14' ($plainCode -eq '14') ('exit ' + $plainCode)
  Check 'and says what to do about it' ($plainSaid.Contains('Run as administrator')) $plainSaid
  Check 'and says nothing has been created or changed' ($plainSaid.Contains('Nothing has been created or changed')) $plainSaid
  Check 'and created neither the installation tree nor the data root' ((-not (Test-Path -LiteralPath $plainInstall)) -and (-not (Test-Path -LiteralPath $plainData))) ($plainInstall + ' / ' + $plainData)
  try { Remove-Item -LiteralPath $scratch -Recurse -Force } catch { Say ('  note  the scratch folder stayed behind: ' + $_.Exception.Message) }
}

Say ''
if ($script:failures -eq 0) {
  Say 'the refusal is in both entry points, before anything is created'
  exit 0
}
Say ($script:failures.ToString() + ' case(s) failed')
exit 1
