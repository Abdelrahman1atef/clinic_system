# 079 (#373, #379): the link the database programs were started through, removed on uninstall.
#
# `native-stack.ps1` starts the PostgreSQL programs from a directory whose path is ASCII, because they read their own path in the system code page: an
# Arabic folder reaches them as question marks and they report their own executable as missing. When the folder the clinic chose has characters outside
# ASCII, that directory is a junction under ProgramData pointing at the folder's `Host\pgsql`. Leaving it behind is a link on the machine that points
# into a folder this uninstall has just deleted - and, if the clinic keeps its data, a stray link inside the folder it kept.
#
# Only a link is removed. A real directory in that place belongs to something else and stays, with the reason printed.
#
# One line on standard output, which the uninstaller appends to its own result file: 0 = removed, 3 = there was nothing there, 4 = there is something
# there and it is not a link, 1 = it could not be removed.

param(
  [string]$LinkPath = (Join-Path $env:ProgramData 'Kelancare\Host\pgsql')
)

$ErrorActionPreference = 'Stop'

try {
  if (-not (Test-Path -LiteralPath $LinkPath)) {
    Write-Output ('there is no link at ' + $LinkPath + ', so nothing was removed')
    exit 3
  }
  $item = Get-Item -LiteralPath $LinkPath -Force
  if (-not ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
    Write-Output ($LinkPath + ' is not a link, so it was left alone')
    exit 4
  }
  # `Delete` without recursion removes the link, never what it points at - which is the whole reason this is not `Remove-Item -Recurse`.
  [System.IO.Directory]::Delete($LinkPath, $false)
  Write-Output ('removed the link ' + $LinkPath)
  exit 0
} catch {
  Write-Output ('the link ' + $LinkPath + ' could not be removed: ' + $_.Exception.Message)
  exit 1
}
