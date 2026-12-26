#Requires -Version 5.1
<#
.SYNOPSIS
  Creates the clinic's `age` key pair on its key media, and records the recipient in the installation's `.env`.

.DESCRIPTION
  079 (#749). Every backup is encrypted to one `age` recipient, and the private key that opens them is not kept on the machine
  (`docs/operations/local-backup-keys.md`). The installer used to write nothing here: `native-stack.ps1` writes the `.env` through `start.sh --demo`,
  which deliberately has no key and no destination, so an installed clinic had no recipient and a backup could not have encrypted anything.

  This is the step that answers that, and it answers it the way `start.sh --init` does on the Docker path: the pair is generated straight onto the
  media the operator names, the recipient goes into `.env`, and the machine never holds the private half.

  The order below is the dependencies':

    1  the arguments   a key folder was named, it is not inside the installation's data, and it is not on the data's own volume
    2  the tool        `age-keygen.exe`, which the installer's binaries step put in `Host\bin`
    3  what is there   an existing key is not replaced: it is the only copy of the thing that opens the clinic's existing backups
    4  the pair        `age-keygen -o <folder>\clinic-age.key`, and the recipient read back from its own output
    5  the record      `BACKUP_AGE_RECIPIENT` and `RECOVERY_KEY_FILE` in `Configuration\.env`, read back after writing
    6  the check       no `AGE-SECRET-KEY-` file appeared anywhere under the data root, which is the layout this whole step exists to prevent

.PARAMETER KeyDir
  The folder on the clinic's key media. A folder on the clinic data's own volume is refused: a key kept beside the database it opens is not a key
  that survives the machine.

.PARAMETER TargetDir
  The backup destination, when it is already known. A key folder inside it is refused for the same reason: the key and the backups must not travel
  together.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\setup\create-backup-key.ps1 -KeyDir E:\clinic-key -TargetDir C:\ProgramData\Kelancare\Backups
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$KeyDir,
  [string]$InstallRoot = 'C:\Program Files\KelanCare',
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  [string]$EnvFile = '',
  [string]$AgeKeygen = '',
  [string]$TargetDir = '',
  # Replacing a key that already exists makes every backup written under the old one unreadable. It is a deliberate act with its own flag, never the
  # default of running the setup again.
  [switch]$ReplaceKey
)

$ErrorActionPreference = 'Stop'
$script:Total = 6
$script:LogFile = Join-Path $env:TEMP ('create-backup-key-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
if ($EnvFile -eq '') { $EnvFile = Join-Path (Join-Path $DataRoot 'Configuration') '.env' }
if ($AgeKeygen -eq '') { $AgeKeygen = Join-Path (Join-Path $InstallRoot 'Host\bin') 'age-keygen.exe' }
$keyFile = Join-Path $KeyDir 'clinic-age.key'

function Say {
  param([string]$Text)
  Write-Host $Text
  Add-Content -LiteralPath $script:LogFile -Value $Text -Encoding ASCII
}

function Fail {
  param([int]$Number, [string]$Expected, [string]$Got, [string]$Hint = '')
  Say ''
  Say ('=' * 78)
  Say ('FAILED at step ' + $Number + '/' + $script:Total)
  Say ('  expected: ' + $Expected)
  Say ('  got:      ' + $Got)
  if ($Hint -ne '') { Say ('  next:     ' + $Hint) }
  Say ('  log:      ' + $script:LogFile)
  Say ('=' * 78)
  exit $Number
}

function Head {
  param([int]$Number, [string]$Text)
  Say ''
  Say ('--- ' + $Number + '/' + $script:Total + '  ' + $Text)
}

# The volume a path is on, as Windows names it: `C:\`. Compared rather than the whole path, because the question is which disk, not which folder.
function Get-VolumeRoot {
  param([string]$Path)
  $full = [System.IO.Path]::GetFullPath($Path)
  $root = [System.IO.Path]::GetPathRoot($full)
  if ($root -eq '') { return '' }
  return $root.TrimEnd('\').ToUpperInvariant()
}

# Is `$Path` the same directory as `$Parent` or under it? Compared with the separator, so `C:\data` does not contain `C:\database`.
function Test-Under {
  param([string]$Path, [string]$Parent)
  if ($Parent -eq '') { return $false }
  $p = [System.IO.Path]::GetFullPath($Path).TrimEnd('\')
  $q = [System.IO.Path]::GetFullPath($Parent).TrimEnd('\')
  if ($p.Equals($q, [System.StringComparison]::OrdinalIgnoreCase)) { return $true }
  return $p.StartsWith($q + '\', [System.StringComparison]::OrdinalIgnoreCase)
}

# One key, set or replaced. No end anchor: .NET's multiline `$` does not match before the `\r` of a CRLF file, so a pattern ending in `$` matches
# nothing there and the change silently does not happen.
function Set-DotEnvValue {
  param([string]$Path, [string]$Key, [string]$Value)
  $raw = [System.IO.File]::ReadAllText($Path)
  $pattern = '(?im)^' + [regex]::Escape($Key) + '=[^\r\n]*'
  if ([regex]::IsMatch($raw, $pattern)) {
    $updated = [regex]::Replace($raw, $pattern, { param($match) $Key + '=' + $Value })
  }
  else {
    $updated = $raw.TrimEnd("`r", "`n") + "`r`n" + $Key + '=' + $Value + "`r`n"
  }
  [System.IO.File]::WriteAllText($Path, $updated, (New-Object System.Text.UTF8Encoding($false)))
}

function Get-DotEnvValue {
  param([string]$Path, [string]$Key)
  foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
    if ($line -match ('^' + [regex]::Escape($Key) + '=(.*)$')) { return $Matches[1].Trim() }
  }
  return ''
}

Say ('create-backup-key: the clinic''s key media')
Say ('                   key    ' + $KeyDir)
Say ('                   data   ' + $DataRoot)

# 1 - the arguments
Head 1 'the key folder'
if ($KeyDir.Trim() -eq '') { Fail 1 'a folder on the clinic''s key media' 'empty' 'Plug the key media in and give the setup its folder.' }
if (-not (Test-Path -LiteralPath $KeyDir -PathType Container)) {
  Fail 1 'the key folder to exist' ($KeyDir + ' is not a folder') 'Plug the media in first: this step writes the private key to it, and a folder it has to invent is a folder on whichever disk answered.'
}
# A UNC path is a share this machine can reach, which is a key this machine can read: the media is meant to leave the building with the person who
# holds it. Refused here as well as on the setup's page, because a silent install can pass any path.
if ($KeyDir.StartsWith('\\')) {
  Fail 1 'a key folder on removable media, not a network share' ($KeyDir + ' is a UNC path') 'Plug the clinic''s USB stick in and give this step a folder on it: a key on a share the machine can reach is a key the machine can read.'
}
if (Test-Under -Path $KeyDir -Parent $DataRoot) {
  Fail 1 'a key folder outside the clinic''s data' ($KeyDir + ' is inside ' + $DataRoot) 'The key that opens the backups must not live beside the database it opens. Choose the removable media.'
}
$dataVolume = Get-VolumeRoot $DataRoot
$keyVolume = Get-VolumeRoot $KeyDir
if ($dataVolume -ne '' -and $keyVolume -eq $dataVolume) {
  Fail 1 ('a key folder on a volume other than ' + $dataVolume) ($KeyDir + ' is on ' + $keyVolume) 'A key on the clinic''s own disk is lost with the machine, which is the day the backups are needed. Use the USB stick.'
}
if ($TargetDir.Trim() -ne '' -and (Test-Under -Path $KeyDir -Parent $TargetDir)) {
  Fail 1 'a key folder that is not inside the backup destination' ($KeyDir + ' is inside ' + $TargetDir) 'The key and the backups must not travel together: whoever takes the disk would have both.'
}
Say ('    ' + $KeyDir + ' on ' + $keyVolume + ', the clinic''s data on ' + $dataVolume)

# 2 - the tool
Head 2 'age-keygen'
if (-not (Test-Path -LiteralPath $AgeKeygen)) {
  Fail 2 'age-keygen.exe in Host\bin' ($AgeKeygen + ' is not there') 'The installer''s binaries step puts age and age-keygen in Host\bin. Run the installation again rather than downloading one here.'
}
Say ('    ' + $AgeKeygen)

# 3 - what is already there
Head 3 'an existing key'
if ((Test-Path -LiteralPath $keyFile) -and -not $ReplaceKey) {
  Fail 3 'no key on this media yet' ($keyFile + ' already exists') 'That file is the only copy of the key that opens this clinic''s existing backups; replacing it makes them unreadable. Move it aside deliberately, or pass -ReplaceKey if you mean it.'
}
Say ('    ' + $keyFile + ' (nothing there yet)')

# 4 - the pair
Head 4 'the key pair'
$previous = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$output = & $AgeKeygen -o $keyFile 2>&1 | ForEach-Object { "$_" }
$code = $LASTEXITCODE
$ErrorActionPreference = $previous
if ($code -ne 0) { Fail 4 'age-keygen to write the pair' ('it exited ' + $code + ': ' + ($output -join ' ')) 'The message above is age''s own; a folder it cannot write to is the usual cause.' }
if (-not (Test-Path -LiteralPath $keyFile)) { Fail 4 'the key file to exist' ($keyFile + ' was not written') 'age-keygen exited 0 and wrote nothing, which is not a state this script can use.' }
$recipient = ''
foreach ($line in $output) {
  $match = [regex]::Match($line, '(age1[0-9a-z]+)')
  if ($match.Success) { $recipient = $match.Groups[1].Value; break }
}
if ($recipient -eq '') { Fail 4 'the public recipient in age-keygen''s output' ($output -join ' ') 'age-keygen prints the recipient on its own line; this could not find one.' }
Say ('    ' + $keyFile + ' written')
Say ('    recipient ' + $recipient)

# 5 - the record
Head 5 'the installation settings'
if (-not (Test-Path -LiteralPath $EnvFile)) {
  Fail 5 'the installation .env to exist' ($EnvFile + ' is not there') 'Run the installation''s own steps first: this step records the recipient in the file the API and the service read.'
}
try {
  Set-DotEnvValue -Path $EnvFile -Key 'BACKUP_AGE_RECIPIENT' -Value $recipient
  Set-DotEnvValue -Path $EnvFile -Key 'RECOVERY_KEY_FILE' -Value $keyFile
}
catch {
  Fail 5 'the recipient to be written into the installation settings' ($_.Exception.Message) 'The file is above; the message names the key it could not write.'
}
if ((Get-DotEnvValue -Path $EnvFile -Key 'BACKUP_AGE_RECIPIENT') -ne $recipient) {
  Fail 5 'BACKUP_AGE_RECIPIENT to read back as written' (Get-DotEnvValue -Path $EnvFile -Key 'BACKUP_AGE_RECIPIENT') 'The write reported no error and the file does not carry it.'
}
Say ('    BACKUP_AGE_RECIPIENT  ' + (Get-DotEnvValue -Path $EnvFile -Key 'BACKUP_AGE_RECIPIENT'))
Say ('    RECOVERY_KEY_FILE     ' + (Get-DotEnvValue -Path $EnvFile -Key 'RECOVERY_KEY_FILE'))

# 6 - the check
Head 6 'no copy of the private key on the machine'
$leaked = @(Get-ChildItem -LiteralPath $DataRoot -Recurse -File -Filter '*age.key' -ErrorAction SilentlyContinue)
$copies = @()
foreach ($file in $leaked) {
  $first = ''
  try { $first = (Get-Content -LiteralPath $file.FullName -TotalCount 1 -ErrorAction SilentlyContinue) } catch { }
  if ($first -like 'AGE-SECRET-KEY-*') { $copies += $file.FullName }
}
if ($copies.Count -gt 0) {
  Fail 6 'no copy of the private key under ' $DataRoot ($copies -join ', ') 'Delete it and keep the key on the media only: this machine must not be able to read its own backups.'
}
Say ('    none under ' + $DataRoot)
Say ''
Say ('the key is on ' + $keyFile + ' and this machine holds only the recipient.')
Say 'Copy that file to a second stick kept somewhere else: it is now the only copy that opens these backups, and no program can check a drawer.'
Say ('log: ' + $script:LogFile)
exit 0
