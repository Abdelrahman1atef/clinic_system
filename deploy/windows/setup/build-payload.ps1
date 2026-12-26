#Requires -Version 5.1
<#
.SYNOPSIS
  Assemble the payload one clinic's installation needs, so the setup that carries it needs nothing else.

.DESCRIPTION
  079 (WP-06, #153). The installation is nine steps in `deploy\windows\native\native-stack.ps1`; this builds the directory those steps run against
  on a machine that has no checkout, no Node.js, no Git, no Docker and no internet.

  What it assembles, and why each piece is here rather than fetched on the clinic's machine:

    bin\        age, age-keygen, rclone, WinSW and caddy. Staged by native-stack.ps1 itself with -BinariesOnly, so the binaries in the payload are
                the ones that script pins, verified by the digests it verifies - not a second list that could drift from it.
    node\       node.exe. The services run `node dist/server.js`; a clinic's machine has no Node.js.
    git\        a portable Git, pruned to `usr` and `etc`. `deploy/local/start.sh` writes the installation's secrets and is a shell script; the
                alternative is a second implementation of the secret generation, which is exactly what would drift.
    server\     the built API, the Prisma schema and migrations, and the production dependencies.
    client\     the built clinic app the gateway serves.
    deploy\     the installation scripts, so the payload runs the same files the CI job runs.
    desktop\    the installer's trust step, generated with the clinic's address at install time.
    postgresql-<version>-windows-x64-binaries.zip   the EDB archive the database service is unpacked from, verified by native-stack.ps1.

  It must run on Windows, as an administrator: staging the binaries runs native-stack's first two steps, and step one sets ACLs.

.PARAMETER PostgresZip
  The EDB Windows binaries archive the installation unpacks. The CI job has it already; it is the same file native-stack.ps1 verifies.

.PARAMETER OutputDir
  Where the payload is written. It is emptied first: a payload with a file left over from an earlier build is a payload nobody can account for.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\setup\build-payload.ps1 -PostgresZip C:\pg\postgresql-16.11-1-windows-x64-binaries.zip -OutputDir desktop\payload
#>
param(
  [Parameter(Mandatory = $true)][string]$PostgresZip,
  [Parameter(Mandatory = $true)][string]$OutputDir,
  [string]$RepoRoot = '',
  # The runtime the payload carries. Empty means the one on the PATH, which is the one `actions/setup-node` installed from `.nvmrc`.
  [string]$NodeExe = '',
  # A portable Git, pinned by tag and by the digest of the self-extracting archive: a payload that installs a shell from an unpinned URL is the same
  # defect as an unpinned binary.
  [string]$PortableGitVersion = 'v2.56.1.windows.2',
  [string]$PortableGitFile = 'PortableGit-2.56.1.2-64-bit.7z.exe',
  [string]$PortableGitSha256 = '61c3b2828a05e801c8b0f70abfd6df3d8af8c25dfd117d96aadb28f6f326f391',
  # 079 (#419): the PostgreSQL archive, pinned the way the portable Git archive is. The value lives in `archive-digest.ps1` beside this file - one
  # copy, loaded by this build and by the four workflows that fetch the archive - so an empty value here means "the pinned one".
  [string]$PostgresZipSha256 = ''
)

$ErrorActionPreference = 'Stop'
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path
# 079 (#419): the pinned digest and the check itself live in `archive-digest.ps1`, which the four Windows workflows load too. One copy: a copy here
# and a copy there could drift, and each would still pass its own comparison.
. (Join-Path $PSScriptRoot 'archive-digest.ps1')
if ($PostgresZipSha256 -eq '') { $PostgresZipSha256 = Get-PostgresZipPin }
# 079 (#566): sharp's WebAssembly fallback, and the check that the native path still holds without it. Dot-sourced rather than inlined so
# `test-sharp-prune.ps1` can drive the same function against a temporary tree instead of reading this file.
. (Join-Path $PSScriptRoot 'sharp-prune.ps1')

if (-not (Test-Path -LiteralPath $PostgresZip)) { throw ('the PostgreSQL archive is not at ' + $PostgresZip) }
$postgresDigest = Assert-ArchiveDigest -Path $PostgresZip -Expected $PostgresZipSha256 -What 'the PostgreSQL archive'
# `Write-Host`, not `Say`: this line runs before this file defines `Say`, and PowerShell needs a function defined before the line that calls it.
Write-Host ('the PostgreSQL archive: sha256 ' + $postgresDigest)

function Say([string] $message) { Write-Host $message }
function Step([string] $message) { Write-Host ''; Write-Host ('--- ' + $message) }

$payload = $OutputDir
if (-not [System.IO.Path]::IsPathRooted($payload)) { $payload = Join-Path (Get-Location).Path $payload }
if (Test-Path -LiteralPath $payload) { Remove-Item -LiteralPath $payload -Recurse -Force }
New-Item -ItemType Directory -Path $payload -Force | Out-Null
Say ('payload: ' + $payload)

# 1 - the binaries, staged by the script that will verify them on the clinic's machine
Step 'the binaries, staged by native-stack.ps1'
$scratch = Join-Path $env:TEMP ('payload-stage-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$stageArguments = @(
  '-NoProfile', '-ExecutionPolicy', 'Bypass',
  '-File', (Join-Path $RepoRoot 'deploy\windows\native\native-stack.ps1'),
  '-RepoRoot', $RepoRoot,
  '-InstallRoot', (Join-Path $scratch 'Install'),
  '-DataRoot', (Join-Path $scratch 'Data'),
  '-PostgresZip', (Resolve-Path -LiteralPath $PostgresZip).Path,
  '-BinariesOnly'
)
& powershell @stageArguments
if ($LASTEXITCODE -ne 0) { throw ('native-stack.ps1 -BinariesOnly exited ' + $LASTEXITCODE + ': the payload was not assembled') }
$binDir = Join-Path $payload 'bin'
New-Item -ItemType Directory -Path $binDir -Force | Out-Null
foreach ($file in @('age.exe', 'age-keygen.exe', 'rclone.exe', 'WinSW.exe', 'caddy.exe')) {
  $source = Join-Path $scratch ('Install\Host\bin\' + $file)
  if (-not (Test-Path -LiteralPath $source)) { throw ($file + ' was not staged by native-stack.ps1') }
  Copy-Item -LiteralPath $source -Destination (Join-Path $binDir $file) -Force
  Say ('    ' + $file + '  ' + (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLower())
}
Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue

# 2 - the runtime
Step 'the runtime'
$nodeSource = $NodeExe
if ($nodeSource -eq '') {
  $found = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($found -ne $null) { $nodeSource = $found.Source }
}
if ($nodeSource -eq '' -or -not (Test-Path -LiteralPath $nodeSource)) { throw 'node.exe was not found: pass -NodeExe, or put it on the PATH' }
New-Item -ItemType Directory -Path (Join-Path $payload 'node') -Force | Out-Null
Copy-Item -LiteralPath $nodeSource -Destination (Join-Path $payload 'node\node.exe') -Force
# 079 (#497): the runtime is pinned by digest and by version, and the payload does not get built with a different one. Every other binary in this payload
# was already pinned; this was the file a clinic's services actually execute. `.nvmrc` names the same version, so the file `actions/setup-node` puts on
# the PATH is the one this pin names - when the runtime moves, the two move together in one pull request.
. (Join-Path $PSScriptRoot 'runtime-pin.ps1')
$node = Assert-NodeExe -Path (Join-Path $payload 'node\node.exe') -ExpectedSha256 (Get-NodeExePin) -ExpectedVersion (Get-NodeExeVersion)
Say ('    node.exe ' + $node.version + ' sha256 ' + $node.sha256)

# 3 - the shell the secret generation runs in
Step 'the portable Git'
$gitArchive = Join-Path $env:TEMP $PortableGitFile
if (-not (Test-Path -LiteralPath $gitArchive)) {
  $url = 'https://github.com/git-for-windows/git/releases/download/' + $PortableGitVersion + '/' + $PortableGitFile
  Say ('    downloading ' + $url)
  $previousProgress = $ProgressPreference
  $ProgressPreference = 'SilentlyContinue'
  try { Invoke-WebRequest -Uri $url -OutFile $gitArchive -UseBasicParsing } finally { $ProgressPreference = $previousProgress }
}
$gitDigest = (Get-FileHash -LiteralPath $gitArchive -Algorithm SHA256).Hash.ToLower()
if ($gitDigest -ne $PortableGitSha256.ToLower()) {
  throw ('the portable Git archive is not the release this build pins: sha256 ' + $gitDigest + ' at ' + $gitArchive + ', expected ' + $PortableGitSha256)
}
$gitTarget = Join-Path $payload 'git'
New-Item -ItemType Directory -Path $gitTarget -Force | Out-Null
# The self-extracting archive takes 7-Zip's switches. `-y` because a payload build must never wait for a dialog.
& $gitArchive -y ('-o' + $gitTarget) | Out-Null
if (-not (Test-Path -LiteralPath (Join-Path $gitTarget 'usr\bin\bash.exe'))) { throw ('the portable Git did not unpack a shell into ' + $gitTarget) }
# `usr` and `etc` are the shell and its tools; `mingw64` is Git itself, which this installation never runs and is most of the archive's size.
#
# 079 (#359): the setup is 696 MB and most of what a clinic waits for is a documentation set it will never open. What goes is the shell's paperwork -
# manual pages, HTML and text docs, the translations of every message it can print, the terminal database, the vim runtime and the Perl library - none of
# which `deploy/local/start.sh` or any script it calls reads. What stays is `usr\bin` (bash, the coreutils, openssl) and the DLLs in `usr\lib` they load,
# and the probe below asks the pruned shell to run the script it is carried for rather than trusting the list.
foreach ($unused in @('mingw64', 'cmd')) {
  $path = Join-Path $gitTarget $unused
  if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
}
foreach ($unused in @('usr\share\man', 'usr\share\doc', 'usr\share\info', 'usr\share\locale', 'usr\share\vim', 'usr\share\vim9', 'usr\share\terminfo', 'usr\share\perl5', 'usr\lib\perl5')) {
  $path = Join-Path $gitTarget $unused
  if (Test-Path -LiteralPath $path) {
    $freed = (Get-ChildItem -LiteralPath $path -Recurse -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
    Remove-Item -LiteralPath $path -Recurse -Force
    Say ('    - ' + $unused + ' (' + [math]::Round($freed / 1MB) + ' MB)')
  }
}
# The shell has to be able to run the script it is carried for, not merely exist. `dirname`, `tr`, `grep`, `sed`, `awk`, `od`, `base64`, `chmod` and
# `openssl` all live in `usr\bin`, and a bash given a script does not read a profile - it inherits the PATH it is handed. A shell that cannot find
# `dirname` computes `start.sh`'s root as empty and reports the installation's `deploy\env.local.example` as missing, which is one missing coreutil
# wearing two hats. The install puts `usr\bin` on the PATH before it calls this shell; this asks the same question here, where a bad payload should be
# stopped rather than shipped.
$bashExe = Join-Path $gitTarget 'usr\bin\bash.exe'
$previousPath = $env:PATH
$env:PATH = (Split-Path -Parent $bashExe) + ';' + $env:PATH
# 079 (#359): and every tool the pruned tree is supposed to still hold, by name, because a removal list is a claim about a shell and the only way to
# check a claim about a shell is to run it. `openssl` is the one that writes the installation's secrets, so a payload that lost it must stop here.
$probeScript = 'dirname /a/b && pwd && tr -d "\r" </dev/null; printf x | base64 >/dev/null; openssl version >/dev/null; chmod --version >/dev/null'
try { $shellProbe = (& $bashExe -c $probeScript 2>&1) } finally { $env:PATH = $previousPath }
if ($LASTEXITCODE -ne 0 -or (($shellProbe -join "`n") -notmatch '(?m)^/a$')) {
  throw ('the payload''s shell cannot run the script it is carried for: `' + $probeScript + '` answered ' + $LASTEXITCODE + ' with ' + ($shellProbe -join ' / '))
}
Say ('    ' + $bashExe + ' (dirname and the rest of usr\bin on its PATH)')

# 4 - the application: the API, its dependencies, and the app the gateway serves
Step 'the server and the app'
$serverSource = Join-Path $RepoRoot 'server'
$serverTarget = Join-Path $payload 'server'
foreach ($item in @('dist', 'prisma', 'package.json')) {
  $source = Join-Path $serverSource $item
  if (-not (Test-Path -LiteralPath $source)) { throw ($item + ' is not in ' + $serverSource + ': build the server first (npm ci, npm run build)') }
}
# 079 (WP-02): and the tree about to travel has to be the one `npm run build` wrote, not a bare `tsc`. A build that skipped the strip ships a
# clinic's installation with its comments in it - including the one that says in English what a local installation withholds - and nothing else
# here would notice: the copy succeeds, the file list is identical, and every path is where it should be. The check is the stripper's own rule
# (`--check`), so there is one definition of "a comment that should not be here"; and it is not a marker file, because a marker an earlier build
# wrote would still be sitting there after a `tsc` had overwritten the tree around it. Its message goes to stdout and its exit code is the verdict.
$stripScript = Join-Path $RepoRoot 'server\scripts\strip-output.cjs'
if (-not (Test-Path -LiteralPath $stripScript)) { throw ('the strip that keeps the program from being a readable checkout is not in the checkout: ' + $stripScript) }
$stripCheck = & node $stripScript --check (Join-Path $serverSource 'dist')
if ($LASTEXITCODE -ne 0) {
  throw ('the server in this payload is not stripped: ' + ($stripCheck -join ' ') + ' - build it with `npm run build` in server\, which runs the strip, rather than `tsc` alone')
}
Say ('    ' + ($stripCheck -join ' '))
New-Item -ItemType Directory -Path $serverTarget -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $serverSource 'dist') -Destination (Join-Path $serverTarget 'dist') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $serverSource 'prisma') -Destination (Join-Path $serverTarget 'prisma') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $serverSource 'package.json') -Destination (Join-Path $serverTarget 'package.json') -Force
# The lockfile comes in here and leaves again after `npm ci`, which is the only thing that reads it: `npm ci` refuses to run without one, and nothing at
# run time reads one. A lockfile left in the installation is what makes a program's folder look like somebody's checkout (#357).
Copy-Item -LiteralPath (Join-Path $serverSource 'package-lock.json') -Destination (Join-Path $serverTarget 'package-lock.json') -Force
# And no source maps, in the program or in the app: a `.map` is the source the build was compiled from, which is not what a clinic runs, and the two
# trees are the only place a build's sources could still reach `Program Files`.
$maps = @(Get-ChildItem -LiteralPath (Join-Path $serverTarget 'dist') -Recurse -File -Filter '*.map' -ErrorAction SilentlyContinue)
foreach ($map in $maps) { Remove-Item -LiteralPath $map.FullName -Force }
if ($maps.Count -gt 0) { Say ('    - ' + $maps.Count + ' source map(s) from server\dist') }
# Production dependencies only, installed here rather than copied: the build tree carries the test toolchain, which is most of its size and none of
# what a clinic runs. `prisma generate` runs in the same step, because the client the API imports is generated code.
Say '    npm ci --omit=dev in the payload (the production dependencies, and the Prisma client)'
$install = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ('Set-Location -LiteralPath ''' + $serverTarget + '''; npm ci --omit=dev --no-audit --no-fund'))
& powershell @install
if ($LASTEXITCODE -ne 0) { throw ('npm ci --omit=dev exited ' + $LASTEXITCODE + ' in the payload: the server has no dependencies to run with') }
# 079 (#357, #359): `--omit=dev` still installs every package's own tests, examples and readme - the files a package's author kept for other developers,
# which nothing that runs imports. They are removed here, and the installation is checked for what it must still hold afterwards rather than trusted.
$nodeModules = Join-Path $serverTarget 'node_modules'
foreach ($file in @('dist\server.js', 'dist\cli\bootstrap.js', 'dist\cli\update\cli.js', 'node_modules\prisma\build\index.js')) {
  if (-not (Test-Path -LiteralPath (Join-Path $serverTarget $file))) { throw ('npm ci --omit=dev did not install something the installation runs: ' + $file) }
}
$pruned = 0
$freed = 0
foreach ($pattern in @('test', 'tests', '__tests__')) {
  foreach ($dir in @(Get-ChildItem -LiteralPath $nodeModules -Recurse -Directory -Filter $pattern -ErrorAction SilentlyContinue)) {
    # Never inside a package's own `dist` or `lib`: a build can name a folder `test` and import it, and the guard for that is the run the lane does.
    if ($dir.FullName -match '\\(dist|lib|build)\\') { continue }
    $size = (Get-ChildItem -LiteralPath $dir.FullName -Recurse -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
    Remove-Item -LiteralPath $dir.FullName -Recurse -Force -ErrorAction SilentlyContinue
    $pruned++
    $freed += $size
  }
}
foreach ($file in @(Get-ChildItem -LiteralPath $nodeModules -Recurse -File -Filter '*.map' -ErrorAction SilentlyContinue)) {
  $freed += $file.Length
  Remove-Item -LiteralPath $file.FullName -Force -ErrorAction SilentlyContinue
  $pruned++
}
Say ('    - ' + $pruned + ' test, docs and map file(s) from node_modules (' + [math]::Round($freed / 1MB) + ' MB)')
# 079 (#566): and sharp's WebAssembly fallback, which npm installs on Windows because it declares no `os` and no `cpu` and which a Windows payload
# never loads. The function is conditional on sharp being in this payload at all: on a branch whose server does not depend on it there is nothing
# to prune and nothing to check, and the build says so instead of failing over a package it never had. What it prunes, it then proves: the libvips
# DLLs and the addon are still there, the fallback is gone, and this payload's own node.exe loads sharp without it.
$sharpPrune = Invoke-SharpPrune -NodeModules $nodeModules -NodeExe (Join-Path $payload 'node\node.exe') -WorkingDirectory $serverTarget
if ($sharpPrune.Pruned) { Say ('    - sharp''s WebAssembly fallback removed (' + [math]::Round($sharpPrune.PrunedBytes / 1MB) + ' MB), and the native binary still loads') }
# And the lockfile leaves with them: it was an input to the install above, and it is not part of the program.
$payloadLock = Join-Path $serverTarget 'package-lock.json'
if (Test-Path -LiteralPath $payloadLock) { Remove-Item -LiteralPath $payloadLock -Force }
# And what the installation must still be able to do. Asked twice, because the two answers mean different things and the lane that hit this needed to know
# which: before the prune, an absent file is `npm ci` not having installed it; after, it is this loop having taken it.
foreach ($file in @('dist\server.js', 'dist\cli\bootstrap.js', 'node_modules\prisma\build\index.js')) {
  if (-not (Test-Path -LiteralPath (Join-Path $serverTarget $file))) { throw ('the prune removed something the installation runs: ' + $file) }
}
$clientDist = Join-Path $RepoRoot 'client\dist'
if (-not (Test-Path -LiteralPath (Join-Path $clientDist 'index.html'))) { throw ('the clinic app is not built: ' + $clientDist + ' has no index.html. Run npm run build -w client first.') }
Copy-Item -LiteralPath $clientDist -Destination (Join-Path $payload 'client\dist') -Recurse -Force
$clientMaps = @(Get-ChildItem -LiteralPath (Join-Path $payload 'client\dist') -Recurse -File -Filter '*.map' -ErrorAction SilentlyContinue)
foreach ($map in $clientMaps) { Remove-Item -LiteralPath $map.FullName -Force }
if ($clientMaps.Count -gt 0) { Say ('    - ' + $clientMaps.Count + ' source map(s) from client\dist') }
# 079 (WP-02): and the web build's own manifest, which names the source file behind every chunk (`src\pages\PatientList.tsx`). The bundle is
# minified, so this file is the one place a source path survives the web build. Nothing the gateway serves reads it - it is the input to
# `client\scripts\check-bundle-size.mjs`, which runs on the build machine - so it stops at the payload boundary rather than being switched off
# in `vite.config.ts`, where the size budget still needs it.
$clientManifest = Join-Path $payload 'client\dist\.vite'
if (Test-Path -LiteralPath $clientManifest) {
  Remove-Item -LiteralPath $clientManifest -Recurse -Force
  Say '    - the web build''s manifest (client\dist\.vite), which names the source file behind every chunk'
}
# 079 (WP-03 T128): and the notices for everything this step put in the payload. Until this existed the installation carried one notice file, for one
# piece of borrowed artwork, while every dependency's licence travelled only as that package's own LICENSE file inside node_modules - and the app's
# dependencies travelled as compiled bytes with no notice at all. `scripts/third-party-notices.mjs` reads the tree as it now stands, after the prune,
# and stops the build rather than writing a file that leaves a package out. It runs on the payload's own pinned runtime, so the file was produced by
# the same node.exe the services run.
$noticesScript = Join-Path $RepoRoot 'scripts\third-party-notices.mjs'
if (-not (Test-Path -LiteralPath $noticesScript)) { throw ('the notices generator is not in the checkout: ' + $noticesScript) }
$bundleManifest = Join-Path $payload 'client\dist\licenses\bundle-packages.json'
if (-not (Test-Path -LiteralPath $bundleManifest)) {
  throw ('the clinic app did not record the packages it bundled: ' + $bundleManifest + ' is missing. Rebuild the app (npm run build -w client), which writes it.')
}
$noticesOut = Join-Path $payload 'THIRD_PARTY_NOTICES.txt'
& (Join-Path $payload 'node\node.exe') $noticesScript '--payload' $payload '--root' $RepoRoot '--bundle' $bundleManifest '--out' $noticesOut
if ($LASTEXITCODE -ne 0) { throw ('the third-party notices were not generated: scripts\third-party-notices.mjs exited ' + $LASTEXITCODE) }
# The same file where the app serves it, so the licence page reads the artifact's notices rather than a second copy. It replaces the artwork notices
# Vite copied from `client\public\licenses`; the generator reproduces those inside the file, so nothing leaves the served path.
Copy-Item -LiteralPath $noticesOut -Destination (Join-Path $payload 'client\dist\licenses\THIRD_PARTY_NOTICES.txt') -Force
Say ('    THIRD_PARTY_NOTICES.txt: ' + [math]::Round((Get-Item -LiteralPath $noticesOut).Length / 1KB) + ' KB, at the payload root and beside the app')

# 079 (#625): and the licence itself. The notices file says what is inside the installation; this says what the clinic may do with it, and it is the one
# document that has to be readable from the installed product rather than from the repository - a clinic that bought a machine has no repository. It is
# copied as it stands: the wording is the owner's, and this step does not touch a byte of it. Missing at the root stops the build, because a payload
# without it ships a product whose terms nobody was given.
$licenceSource = Join-Path $RepoRoot 'LICENSE'
if (-not (Test-Path -LiteralPath $licenceSource)) {
  throw ('the licence is not in the checkout: ' + $licenceSource + ' is missing, and every installation carries it')
}
$licenceOut = Join-Path $payload 'client\dist\licenses\LICENSE.txt'
Copy-Item -LiteralPath $licenceSource -Destination $licenceOut -Force
Say ('    LICENSE.txt: ' + [math]::Round((Get-Item -LiteralPath $licenceOut).Length / 1KB) + ' KB, beside the notices')

# 5 - the installation scripts themselves
Step 'the installation scripts'
# 079 (#749): `deploy\backup` travels too. It is what the recovery service runs - `backup.sh`, `target-guard.sh`, `check-key.sh`, `restore.sh`,
# `restore-documents.sh`, `rehearsal-record.sh` and `manifest.mjs` - and the payload shipped without it, so an installation had no backup service
# and, once the installer ran one, would have had nothing for it to execute.
foreach ($item in @('deploy\local', 'deploy\windows', 'deploy\backup', 'desktop\installer')) {
  $source = Join-Path $RepoRoot $item
  $target = Join-Path $payload $item
  New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
  Copy-Item -LiteralPath $source -Destination $target -Recurse -Force
}
Copy-Item -LiteralPath (Join-Path $RepoRoot 'deploy\env.local.example') -Destination (Join-Path $payload 'deploy\env.local.example') -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'install-host.ps1') -Destination (Join-Path $payload 'install-host.ps1') -Force
# 079 (#497): and the pin travels with it, because `install-host.ps1` dot-sources this file to compare the runtime it is about to run against the runtime
# this payload recorded. The first payload built with the pin did not stage it, and the installation stopped at `D:\payload\runtime-pin.ps1 is not
# recognized` on a machine with nothing on it - the check was in the repo and absent from the thing a clinic runs.
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'runtime-pin.ps1') -Destination (Join-Path $payload 'runtime-pin.ps1') -Force
# 079 (#357): and not the script that built this payload. `deploy\windows\setup\build-payload.ps1` is a build tool - it downloads a portable Git and runs
# `npm ci` - and it was travelling in every setup because the whole `deploy\windows` tree was copied. The installation runs `install-host.ps1` and
# `deploy\windows\native\*`; this is the one file in that tree that is not for it.
$buildScript = Join-Path $payload 'deploy\windows\setup\build-payload.ps1'
if (Test-Path -LiteralPath $buildScript) { Remove-Item -LiteralPath $buildScript -Force }
# 079 (#566): and the two files that prune, for the same reason - the installation never runs them. `sharp-prune.ps1` is dot-sourced by the build
# above, and `test-sharp-prune.ps1` is its test.
foreach ($buildOnly in @('sharp-prune.ps1', 'test-sharp-prune.ps1')) {
  $stale = Join-Path $payload ('deploy\windows\setup\' + $buildOnly)
  if (Test-Path -LiteralPath $stale) { Remove-Item -LiteralPath $stale -Force }
}
Say '    deploy\, desktop\installer\, install-host.ps1, runtime-pin.ps1'

# 6 - the database archive, as it is: native-stack.ps1 verifies it by content before it unpacks anything
Step 'the database archive'
Copy-Item -LiteralPath (Resolve-Path -LiteralPath $PostgresZip).Path -Destination (Join-Path $payload (Split-Path -Leaf $PostgresZip)) -Force
Say ('    ' + (Split-Path -Leaf $PostgresZip))

# 7 - what this payload is, written down where the installation can be asked about later
Step 'the manifest'
$manifest = [ordered]@{
  builtAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  revision = (& git -C $RepoRoot rev-parse HEAD)
  node = $node.version
  # 079 (#497): what shipped, not what the build intended. The measurement script reads this, and so does the install: a runtime that differs from the
  # one recorded here is not the runtime that was qualified.
  nodeSha256 = $node.sha256
  binaries = @{}
  postgresArchive = Split-Path -Leaf $PostgresZip
  postgresArchiveSha256 = (Get-FileHash -LiteralPath (Join-Path $payload (Split-Path -Leaf $PostgresZip)) -Algorithm SHA256).Hash.ToLower()
  portableGit = $PortableGitVersion
  # 079 (WP-03 T128): the notices file's digest, recorded the way the binaries' are, so what an installation carries can be compared with what this
  # build produced without trusting either side's word for it.
  thirdPartyNoticesSha256 = (Get-FileHash -LiteralPath (Join-Path $payload 'THIRD_PARTY_NOTICES.txt') -Algorithm SHA256).Hash.ToLower()
  # 079 (#625): the licence's digest too, so an installation can be compared with the tree it was built from rather than taken on trust.
  licenceSha256 = (Get-FileHash -LiteralPath (Join-Path $payload 'client\dist\licenses\LICENSE.txt') -Algorithm SHA256).Hash.ToLower()
}
foreach ($file in @('age.exe', 'age-keygen.exe', 'rclone.exe', 'WinSW.exe', 'caddy.exe')) {
  $manifest.binaries[$file] = (Get-FileHash -LiteralPath (Join-Path $binDir $file) -Algorithm SHA256).Hash.ToLower()
}
$manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $payload 'manifest.json') -Encoding UTF8

# 079 (#359): where the megabytes are, by name. A size nobody can break down is a number a person has to take on trust, and the next question after
# "it is 696 MB" is always "of what".
Say ''
Say 'what the setup carries, largest first:'
$byEntry = Get-ChildItem -LiteralPath $payload -Force | ForEach-Object {
  $size = if ($_.PSIsContainer) { (Get-ChildItem -LiteralPath $_.FullName -Recurse -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum } else { $_.Length }
  [pscustomobject]@{ Name = $_.Name; MB = [math]::Round($size / 1MB) }
}
$byEntry | Sort-Object MB -Descending | ForEach-Object { Say ('  ' + $_.Name.PadRight(48) + $_.MB + ' MB') }
$bytes = (Get-ChildItem -LiteralPath $payload -Recurse -File | Measure-Object -Property Length -Sum).Sum
Say ''
Say ('payload: ' + $payload)
Say ('         ' + [math]::Round($bytes / 1MB) + ' MB, revision ' + $manifest.revision)
