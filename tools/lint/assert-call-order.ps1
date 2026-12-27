<#
.SYNOPSIS
  Fails when a PowerShell script calls a function that is defined later in the same file.

.DESCRIPTION
  The defect this exists for: `native-stack.ps1` called a function at line 1217 that was defined at line 1381. Under
  `$ErrorActionPreference = 'Stop'` that is a CommandNotFoundException that kills the install at step 8, and no test could
  see it because nothing runs a script's step order.

  The rules, stated so the check does not become noise:

    * Only functions defined in the SAME file count. A call to something from a dot-sourced file or a module is not this
      defect and is never reported.
    * A call at the top level of the script must come after the definition: PowerShell executes top-level statements in
      order, so a call before the definition throws.
    * A call inside a function body is NOT reported. Whether it is a defect depends on when the caller runs, and the
      parser cannot tell: a function that calls a later-defined helper is fine when the file defines everything before it
      starts doing work, and broken when it does not. This check does not guess. What it covers is the shape that actually
      shipped: a call in the script's own top-level code, before the definition. That is also where the defect bites first,
      because top-level code runs immediately.
    * A definition inside a block that may not run (`if`, `try`, a scriptblock) is treated as its line number says. The
      check does not attempt to model whether the branch ran.

  What it does not cover, said plainly: dynamic invocation (`& $name`, `Invoke-Expression`), a function defined in a file
  that is dot-sourced later, and calls that reach a function through an alias or a `Set-Item function:` definition.

.PARAMETER Root
  The directory to scan. Defaults to the repository root: the nearest parent of this script that holds `.git`. Every `.ps1`
  below it is scanned, except the fixtures and anything under `node_modules` (third-party scripts, not ours) or `.git`.

.PARAMETER SelfTest
  Runs the fixtures in `lint/fixtures` first: one file that calls before defining, which must be reported, one that
  defines first, which must not, and one that does not parse, which must be reported with its file and line. A check that
  cannot fail on a known-bad file is not a check.
#>
[CmdletBinding()]
param(
  [string] $Root,
  [switch] $SelfTest
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-RepositoryRoot {
  $directory = Get-Item -LiteralPath $PSScriptRoot
  while ($directory) {
    if (Test-Path -LiteralPath (Join-Path $directory.FullName '.git')) { return $directory.FullName }
    $directory = $directory.Parent
  }
  return (Join-Path $PSScriptRoot '..')   # not a git checkout: scan the folder that holds this one
}

if (-not $Root) { $Root = Get-RepositoryRoot }

function Get-ScriptAnalysis {
  param([string] $Path)

  $tokens = $null
  $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path -LiteralPath $Path), [ref]$tokens, [ref]$errors)
  if ($errors -and $errors.Count -gt 0) {
    return [pscustomobject]@{ Path = $Path; ParseErrors = @($errors | ForEach-Object { "line $($_.Extent.StartLineNumber): $($_.Message)" }); Findings = @() }
  }

  # every function this file defines, by bare name, with the line it is defined on
  $definitions = @{}
  foreach ($fn in $ast.FindAll({ $args[0] -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true)) {
    $name = $fn.Name
    if ($name -match ':') { $name = $name.Split(':')[-1] }   # function global:Foo / script:Foo
    if (-not $definitions.ContainsKey($name)) { $definitions[$name] = $fn.Extent.StartLineNumber }
  }

  # every function definition, so a call can be attributed to the function it sits inside
  $enclosing = $ast.FindAll({ $args[0] -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true) |
    ForEach-Object { [pscustomobject]@{ Name = $_.Name; Start = $_.Extent.StartLineNumber; End = $_.Extent.EndLineNumber } }

  $findings = New-Object System.Collections.Generic.List[object]
  foreach ($command in $ast.FindAll({ $args[0] -is [System.Management.Automation.Language.CommandAst] }, $true)) {
    $name = $command.GetCommandName()
    if (-not $name) { continue }                       # & $variable, Invoke-Expression, an operator
    if ($name -match '[:\\/.]') { continue }           # module-qualified, a path, a cmdlet with a scope prefix
    if (-not $definitions.ContainsKey($name)) { continue }   # not this file's function: not this defect

    $callLine = $command.Extent.StartLineNumber
    $definitionLine = $definitions[$name]

    # the function whose body this call sits in, if any (the innermost one that contains the call line)
    $caller = $enclosing |
      Where-Object { $_.Start -le $callLine -and $callLine -le $_.End -and $_.Name -ne $name } |
      Sort-Object -Property Start -Descending |
      Select-Object -First 1

    # inside a function body: not this check's question (see the header - whether it is a defect depends on when the
    # caller runs, which the parser cannot tell)
    if ($caller) { continue }

    if ($definitionLine -lt $callLine) { continue }         # defined before the call: fine
    $findings.Add([pscustomobject]@{
      Path = $Path; Call = $callLine; Function = $name; Definition = $definitionLine; Caller = 'the top level'
      Message = "$Path`:$callLine calls '$name' at the top level, but it is defined at line $definitionLine"
    })
  }

  return [pscustomobject]@{ Path = $Path; ParseErrors = @(); Findings = $findings.ToArray() }
}

function Get-SourceScript {
  param([string] $Directory)

  # `-Force`, because a directory whose name starts with a dot is hidden on the Linux runner and would be skipped without
  # it: `.specify/` holds 11 of this repository's scripts, and a check that silently ignores them is not the check its
  # name promises. `node_modules` is the only source exclusion - it is not our code - and `.git` is not source at all.
  return @(Get-ChildItem -LiteralPath $Directory -Filter '*.ps1' -Recurse -File -Force |
    Where-Object { $_.FullName -notmatch '[\\/]lint[\\/]fixtures[\\/]' -and
                   $_.FullName -notmatch '[\\/]node_modules[\\/]' -and
                   $_.FullName -notmatch '[\\/]\.git[\\/]' })
}

function Invoke-Check {
  param([System.IO.FileInfo[]] $Files)

  $findings = New-Object System.Collections.Generic.List[object]
  $parseErrors = New-Object System.Collections.Generic.List[string]
  foreach ($file in $Files) {
    $result = Get-ScriptAnalysis -Path $file.FullName
    foreach ($e in $result.ParseErrors) { $parseErrors.Add("$($file.FullName): $e") }
    foreach ($f in $result.Findings) { $findings.Add($f) }
  }
  return [pscustomobject]@{ Files = $Files.Count; Findings = $findings.ToArray(); ParseErrors = $parseErrors.ToArray() }
}

# One line per problem. `$error` is PowerShell's own read-only variable, whatever its case: a loop that used it as its name
# died on the first parse error it had to print (#960).
function Get-ReportLine {
  param($Result)

  foreach ($parseError in $Result.ParseErrors) { "parse: $parseError" }
  foreach ($finding in $Result.Findings) { "call-order: $($finding.Message)" }
}

if ($SelfTest) {
  $fixtures = Join-Path $PSScriptRoot 'fixtures'
  $bad = Join-Path $fixtures 'call-before-definition.ps1'
  $good = Join-Path $fixtures 'definition-before-call.ps1'
  $badResult = Get-ScriptAnalysis -Path $bad
  $goodResult = Get-ScriptAnalysis -Path $good
  if ($badResult.Findings.Count -ne 1) {
    throw "self test: the known-bad fixture produced $($badResult.Findings.Count) finding(s), expected exactly 1"
  }
  if ($goodResult.Findings.Count -ne 0) {
    throw "self test: the known-good fixture produced $($goodResult.Findings.Count) finding(s), expected none"
  }
  $broken = Get-Item -LiteralPath (Join-Path $fixtures 'does-not-parse.ps1')
  $reported = @(Get-ReportLine -Result (Invoke-Check -Files $broken))
  if (-not ($reported -like "parse: $($broken.FullName): line 5: *")) {
    throw "self test: the fixture that does not parse was not reported with its file and line, got: $($reported -join '; ')"
  }
  Write-Output "self test: the call-before-definition fixture is caught, the definition-before-call fixture is clean, the broken one is named"
}

$result = Invoke-Check -Files (Get-SourceScript -Directory (Resolve-Path -LiteralPath $Root).Path)

Get-ReportLine -Result $result

if ($result.ParseErrors.Count -gt 0 -or $result.Findings.Count -gt 0) {
  Write-Output ""
  Write-Output "$($result.Findings.Count) call(s) before their definition in $($result.Files) file(s); $($result.ParseErrors.Count) parse error(s)"
  exit 1
}

Write-Output "$($result.Files) file(s): every call to a same-file function comes after its definition"
exit 0
