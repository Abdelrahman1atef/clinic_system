# 079 (#153, #356): the line this installation wrote into the hosts file, removed on uninstall.
#
# `native-stack.ps1` step 9 adds `127.0.0.1 <the clinic's name>` so the clinic answers on a name rather than a loopback address - the API refuses a
# loopback origin because a passkey's relying party needs a stable name. Leaving that line behind after the product is gone is a name on the machine
# that resolves to nothing, and on a machine that is later used for something else it is a name that resolves to whatever listens on 127.0.0.1 next.
#
# Only the lines this product could have written are removed: an address column of `127.0.0.1` or `::1`, and the clinic's own name among the names on
# that line. A line somebody edited by hand to point the name somewhere else is not ours to delete, and it stays - with the count reported, so a
# person reading the uninstall log can see what happened.
#
# The result is one line on standard output, which the uninstaller appends to its own result file: 0 = removed, 3 = there was nothing to remove,
# 2 = the address has no name in it, 1 = the file could not be written. It prints rather than writing that file itself because the uninstaller holds
# the handle open, and two writers to one file is how a result line disappears.

param(
  [Parameter(Mandatory = $true)][string]$ClinicAddress,
  [string]$HostsPath = (Join-Path $env:SystemRoot 'System32\drivers\etc\hosts')
)

$ErrorActionPreference = 'Stop'

try {
  $name = ([Uri]$ClinicAddress).Host
} catch {
  Write-Output ('the address "' + $ClinicAddress + '" is not an address, so no hosts line was looked for')
  exit 2
}
if ([string]::IsNullOrWhiteSpace($name)) {
  Write-Output ('the address "' + $ClinicAddress + '" has no name in it, so no hosts line was looked for')
  exit 2
}

if (-not (Test-Path -LiteralPath $HostsPath)) {
  Write-Output ('there is no hosts file at ' + $HostsPath + ', so nothing was removed')
  exit 3
}

$lines = [System.IO.File]::ReadAllLines($HostsPath)
$kept = New-Object System.Collections.Generic.List[string]
$removed = 0
foreach ($line in $lines) {
  $trimmed = $line.Trim()
  $ours = $false
  if ($trimmed.Length -gt 0 -and -not $trimmed.StartsWith('#')) {
    $columns = $trimmed -split '\s+'
    if ($columns.Length -ge 2 -and ($columns[0] -eq '127.0.0.1' -or $columns[0] -eq '::1')) {
      # The names on the line, after the address. `-contains` on strings ignores case, which a name in a hosts file should.
      if ($columns[1..($columns.Length - 1)] -contains $name) { $ours = $true }
    }
  }
  if ($ours) { $removed += 1 } else { $kept.Add($line) }
}

if ($removed -eq 0) {
  Write-Output ('the hosts file has no line for ' + $name + ', so nothing was removed')
  exit 3
}

try {
  [System.IO.File]::WriteAllLines($HostsPath, $kept, (New-Object System.Text.UTF8Encoding($false)))
} catch {
  Write-Output ('the hosts file could not be written: ' + $_.Exception.Message)
  exit 1
}

Write-Output ('removed ' + $removed + ' line(s) for ' + $name + ' from the hosts file')
exit 0
