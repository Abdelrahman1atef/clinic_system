# T071-01 (079 WP-05): the host-side half of the same-device guard, for Windows.
#
# The container-side guard (`deploy/backup/target-guard.sh`) compares device numbers, which is exact on a Linux host. On Docker Desktop
# those numbers are synthetic - two different host disks can report the same one - so on the clinic's first platform the container cannot
# tell a detached backup disk from an attached one. The host can, and this is where that answer is produced: the backup target must be on a
# different *disk* from the data it exists to survive.
#
# The two cases it exists for, both of which look like a working backup from inside the container:
#   - the USB disk is detached and the operator pointed the target at a folder on C:, so every "backup" lands on the system disk;
#   - the target path is on the system disk because it was never a removable disk at all.
#
# Run it before the first backup and whenever the target changes. It is in the run sheet's acceptance (deploy/local/README.md), because a
# check nobody runs is the same as no check.
#
#   powershell -ExecutionPolicy Bypass -File deploy\local\backup-target-check.ps1 -Target D:\clinic-backup
#
# Exit codes: 0 different disk, 2 the target directory does not exist, 3 the target is on the data's disk, 4 the target's disk could not be
# identified (a path without a drive letter, or a volume Windows does not expose as a partition).

param(
  [Parameter(Mandatory = $true)][string]$Target,
  # Where the clinic's data lives. Docker Desktop keeps its disk image on the system drive by default.
  [string]$Data = "$env:SystemDrive\ProgramData\DockerDesktop"
)

function Refuse([int]$code, [string]$event, [string]$message) {
  $line = [ordered]@{ event = $event; target = $Target; data = $Data; reason = $message } | ConvertTo-Json -Compress
  [Console]::Error.WriteLine($line)
  exit $code
}

if (-not (Test-Path -LiteralPath $Target -PathType Container)) {
  Refuse 2 'backup_target_missing' 'the target directory does not exist: a detached disk leaves an empty mount point or nothing, and either way there is no copy to make'
}

function Get-DiskNumberOf([string]$path) {
  $root = [System.IO.Path]::GetPathRoot((Resolve-Path -LiteralPath $path).Path)
  if ([string]::IsNullOrEmpty($root) -or $root.Length -lt 2 -or $root[1] -ne ':') { return $null }
  $letter = $root.Substring(0, 1)
  $partition = Get-Partition -DriveLetter $letter -ErrorAction SilentlyContinue
  if ($null -eq $partition) { return $null }
  return $partition.DiskNumber
}

$dataPath = $Data
if (-not (Test-Path -LiteralPath $dataPath -PathType Container)) { $dataPath = "$env:SystemDrive\" }

$targetDisk = Get-DiskNumberOf $Target
$dataDisk = Get-DiskNumberOf $dataPath

if ($null -eq $targetDisk) {
  Refuse 4 'backup_target_disk_unknown' "the target's disk could not be identified - use a path with a drive letter (for example D:\clinic-backup), not a UNC path or a mounted folder without one"
}
if ($null -eq $dataDisk) {
  Refuse 4 'backup_data_disk_unknown' "the data disk could not be identified from $dataPath - pass -Data with the directory the clinic's data lives in"
}

if ($targetDisk -eq $dataDisk) {
  Refuse 3 'backup_target_same_disk' "the target is on disk $targetDisk, the same disk as the data it exists to survive - attach the backup disk and point the target at it"
}

Write-Output "backup-target-check: $Target is on disk $targetDisk, the data on disk $dataDisk - different disks"
exit 0
