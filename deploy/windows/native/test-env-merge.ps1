#Requires -Version 5.1
<#
.SYNOPSIS
  The .env merge: what it adds, what it must never touch, and what it refuses to invent.

.DESCRIPTION
  079 (#407). `native-stack.ps1` writes the installation's `.env` once and never overwrites it. That is right for the secrets in it and wrong for the settings
  around them: a machine installed before the challenge store moved to the database kept a `.env` with no `CHALLENGE_STORE`, `env.ts` defaulted to `redis`,
  and the second sign-in step answered 500 `RedisNotInProfileError` on a machine with no Redis at all. Found on the owner's own machine on 2026-12-22.

  `Merge-MissingEnvKeys` is taken out of `native-stack.ps1` by its AST, so what is exercised is the installer's own function rather than a copy. Three
  cases, one per promise in the comment beside it:

    1. a key the file does not have is added, and the line says which;
    2. a key the file does have is left exactly as it was - the value is the installation's, and losing one is unrecoverable;
    3. a key whose template value is a placeholder is not copied. It is named, and the caller fails, because a placeholder is not a value.

  Exits 0 when every case holds, 1 otherwise. Needs nothing but a temporary directory.
#>
param(
  [string]$Stack = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($Stack -eq '') { $Stack = Join-Path $PSScriptRoot 'native-stack.ps1' }

$script:failures = 0
function Say { param([string]$Text) Write-Host $Text }
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Stack, [ref]$tokens, [ref]$parseErrors)
if ($null -ne $parseErrors -and $parseErrors.Count -gt 0) {
  Say ('native-stack.ps1 does not parse: ' + $parseErrors[0].Message)
  exit 1
}
foreach ($name in @('Merge-MissingEnvKeys', 'Write-EnvMerge', 'Update-EnvFromTemplate')) {
  $found = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name }, $true)
  if ($found.Count -ne 1) {
    Say ('expected exactly one ' + $name + ' in native-stack.ps1, found ' + $found.Count)
    exit 1
  }
  Invoke-Expression $found[0].Extent.Text
}

$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('env-merge-' + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch -Force | Out-Null
try {
  $template = Join-Path $scratch 'env.local.example'
  $target = Join-Path $scratch '.env'
  @(
    '# a comment the merge must not copy twice',
    'SESSION_STORE=postgres',
    'CHALLENGE_STORE=postgres',
    'DATABASE_SESSION_STORE_URL=postgresql://app_session_store:GENERATE_ME@postgres:5432/clinic_system?schema=public',
    'JWT_SECRET=GENERATE_ME'
  ) -join "`n" | Set-Content -LiteralPath $template -NoNewline -Encoding UTF8

  Say 'a key the installation does not have'
  # The file as an installation made before the challenge store moved would have it: SESSION_STORE there, CHALLENGE_STORE missing, and its own secrets.
  @('SESSION_STORE=postgres', 'JWT_SECRET=the-installations-own-secret', 'DATABASE_SESSION_STORE_URL=postgresql://app_session_store:its-own-password@127.0.0.1:5432/clinic_system') -join "`n" | Set-Content -LiteralPath $target -NoNewline -Encoding UTF8
  $result = Update-EnvFromTemplate -Template $template -Target $target
  $after = [System.IO.File]::ReadAllText($target)
  Check 'the missing key is added' ($after -match '(?m)^CHALLENGE_STORE=postgres$') ('file now reads: ' + $after)
  Check 'and its name is reported, so a log says what changed' (($result.Added -contains 'CHALLENGE_STORE')) ('reported: ' + ($result.Added -join ','))
  Check 'a value the file already had is untouched' ($after -match '(?m)^JWT_SECRET=the-installations-own-secret$' -and $after -match 'its-own-password') ('file now reads: ' + $after)
  Check 'and is not reported as added' (-not ($result.Added -contains 'JWT_SECRET')) ('reported: ' + ($result.Added -join ','))

  Say 'planning does not write'
  $plannedTarget = Join-Path $scratch '.env.planned'
  @('SESSION_STORE=postgres') -join "`n" | Set-Content -LiteralPath $plannedTarget -NoNewline -Encoding UTF8
  $beforePlan = [System.IO.File]::ReadAllText($plannedTarget)
  $null = Merge-MissingEnvKeys -Template $template -Target $plannedTarget
  Check 'the plan alone leaves the file untouched' ([System.IO.File]::ReadAllText($plannedTarget) -eq $beforePlan) 'the planning call wrote to the file'

  Say 'a file that already has everything'
  $before = [System.IO.File]::ReadAllText($target)
  $again = Update-EnvFromTemplate -Template $template -Target $target
  Check 'nothing is added the second time' ($again.Added.Count -eq 0) ('reported: ' + ($again.Added -join ','))
  Check 'and the file is byte-for-byte what it was' ([System.IO.File]::ReadAllText($target) -eq $before) 'the second run changed the file'

  Say 'a key whose value must be generated'
  $placeholderTemplate = Join-Path $scratch 'placeholder.example'
  @('AGE_PUBLIC_KEY=GENERATE_ME', 'SESSION_STORE=postgres') -join "`n" | Set-Content -LiteralPath $placeholderTemplate -NoNewline -Encoding UTF8
  $placeholderTarget = Join-Path $scratch '.env.placeholder'
  @('SESSION_STORE=postgres') -join "`n" | Set-Content -LiteralPath $placeholderTarget -NoNewline -Encoding UTF8
  $refused = Update-EnvFromTemplate -Template $placeholderTemplate -Target $placeholderTarget
  Check 'a placeholder is named rather than copied' (($refused.NeedValue -contains 'AGE_PUBLIC_KEY') -and ($refused.Added.Count -eq 0)) ('added: ' + ($refused.Added -join ',') + ' / needs a value: ' + ($refused.NeedValue -join ','))
  Check 'and the file is not given a placeholder value' (-not ([System.IO.File]::ReadAllText($placeholderTarget) -match 'GENERATE_ME')) ('file now reads: ' + [System.IO.File]::ReadAllText($placeholderTarget))

  Say 'a refusal after a key that could have been added'
  # The ordering the installer relies on: a template with one plain key missing AND one that needs a value must leave the file untouched. Adding the plain
  # key first and then refusing would half-migrate a file the operator did not ask to change.
  $mixedTemplate = Join-Path $scratch 'mixed.example'
  @('SESSION_STORE=postgres', 'CHALLENGE_STORE=postgres', 'AGE_PUBLIC_KEY=GENERATE_ME') -join "`n" | Set-Content -LiteralPath $mixedTemplate -NoNewline -Encoding UTF8
  $mixedTarget = Join-Path $scratch '.env.mixed'
  @('SESSION_STORE=postgres') -join "`n" | Set-Content -LiteralPath $mixedTarget -NoNewline -Encoding UTF8
  $beforeMixed = [System.IO.File]::ReadAllText($mixedTarget)
  # The real caller, not an `if` written here: the previous version of this case made the decision itself, so a caller that wrote first and refused second
  # would have passed every case in the file.
  $mixed = Update-EnvFromTemplate -Template $mixedTemplate -Target $mixedTarget
  Check 'the caller refuses' ($mixed.Refused -contains 'AGE_PUBLIC_KEY') ('refused: ' + ($mixed.Refused -join ','))
  Check 'and a refusal leaves the file exactly as it was, including keys that could have been added' ([System.IO.File]::ReadAllText($mixedTarget) -eq $beforeMixed) ('file now reads: ' + [System.IO.File]::ReadAllText($mixedTarget))
  Check 'and the refusal reports nothing as added' ($mixed.Added.Count -eq 0) ('added: ' + ($mixed.Added -join ','))
} finally {
  Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue
}

Say ''
if ($script:failures -gt 0) { Say ($script:failures.ToString() + ' case(s) failed'); exit 1 }
Say 'the .env merge adds what is missing, keeps what is there, and invents nothing'
exit 0
