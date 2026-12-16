<#
.SYNOPSIS
  WP-01 functional run package (POC-001 to POC-023) for a Windows 11 host with Docker Desktop and WSL 2.

.DESCRIPTION
  Five actions, in order: preflight, start, run, stop, report. `-Action all` does all five and stops at the first failure.
  Read README.md first: it says what is automated, what is not, and where elevation appears.

  The exit status is part of the contract: 0 only when every implemented case passed, the teardown found no residue and
  the run executed the SHA the manifest recorded. Anything else exits non-zero.

  Nothing here has been executed. A run is evidence for the SHA it records and nothing else.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)]
    [ValidateSet('preflight','start','run','stop','report','all')]
    [string]$Action,

    [string]$RunDir,
    [string]$RepoRoot,
    [hashtable]$Ports = @{ Postgres = 15432; Redis = 16379; Api = 18080; Web = 18000; Storage = 19000 },
    [switch]$AllowFirewallChanges,
    [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
# The repository root is five levels up from this script. Split-Path rather than a joined '..\..' literal, so the same
# line works on Windows and on any POSIX shell the parse job runs in.
if (-not $RepoRoot) {
    $probe = $PSScriptRoot
    for ($i = 0; $i -lt 5; $i++) { $probe = Split-Path -Parent $probe }
    $RepoRoot = $probe
}
. (Join-Path $PSScriptRoot 'lib\common.ps1')
. (Join-Path $PSScriptRoot 'lib\stack.ps1')
. (Join-Path $PSScriptRoot 'lib\api.ps1')

$script:ExitCode = 0

# Case order is the acceptance order. A case without an implementation fails as not_implemented; it never passes by default.
$script:CaseOrder = @(
    'POC-001','POC-002','POC-003','POC-004','POC-005','POC-006','POC-007','POC-008','POC-009','POC-010','POC-011',
    'POC-012','POC-013','POC-014','POC-015','POC-016','POC-017','POC-018','POC-019','POC-020','POC-021','POC-022','POC-023'
)

function Get-RunPaths([string]$Dir) {
    return [pscustomobject]@{
        RunDir    = $Dir
        DataDir   = (Join-Path $Dir 'stack\data')
        CasesDir  = (Join-Path $Dir 'cases')
        EnvDir    = (Join-Path $Dir 'env')
        StackDir  = (Join-Path $Dir 'stack')
        Preflight = (Join-Path $Dir 'preflight')
        Manifest  = (Join-Path $Dir 'manifest.json')
    }
}

function Get-CaseContext([string]$Dir, [string]$Repo) {
    $p = Get-RunPaths $Dir
    $manifest = Get-Content -Path $p.Manifest -Raw | ConvertFrom-Json
    return [pscustomobject]@{
        RunId         = $manifest.run_id
        ProjectName   = 'wp01' + ($manifest.run_id -replace '[^a-zA-Z0-9]','')
        RunDir        = $p.RunDir
        DataDir       = $p.DataDir
        CasesDir      = $p.CasesDir
        RepoRoot      = $Repo
        Sha           = $manifest.sha
        Ports         = $manifest.ports
        BaseUrl       = "http://127.0.0.1:$($manifest.ports.api)"
        OwnerEmail    = $manifest.owner_email
        OwnerPassword = $null
        Firewall      = $false
    }
}

function Restore-Isolation($Ctx) {
    # POC-017 moves containers off the default network. If a run dies inside that window the stack keeps no egress, and
    # every case after it fails for a reason that has nothing to do with the case. The intent is written before the move,
    # so a later start or run can put it back instead of inheriting a broken stack.
    $marker = Join-Path $Ctx.RunDir 'stack\isolation.json'
    if (-not (Test-Path $marker)) { return $false }
    $state = Get-Content -Path $marker -Raw | ConvertFrom-Json
    $defaultNet = "$($Ctx.ProjectName)_default"
    foreach ($name in @($state.moved)) {
        & docker network connect $defaultNet $name 2>&1 | Out-Null
        & docker network disconnect $state.offline_network $name 2>&1 | Out-Null
    }
    foreach ($name in @($state.others)) {
        if ($name) { & docker network disconnect $state.offline_network $name 2>&1 | Out-Null }
    }
    if ($state.sidecar) { & docker rm -f $state.sidecar 2>&1 | Out-Null }
    & docker network rm $state.offline_network 2>&1 | Out-Null
    Remove-Item $marker -Force
    Write-Host "restored the stack after an interrupted POC-017: containers back on $defaultNet"
    return $true
}

function Assert-SameSha($Ctx) {
    # The SHA is what makes a run evidence. Re-checked before the images are built and before a case executes, because
    # an hour of building is long enough for a branch to move underneath it.
    $now = (& git -C $Ctx.RepoRoot rev-parse HEAD).Trim()
    $dirty = (& git -C $Ctx.RepoRoot status --porcelain) -join "`n"
    if ($now -ne $Ctx.Sha) {
        throw "The working tree is at $now but this run's manifest records $($Ctx.Sha). A run is evidence for one SHA; start a new run."
    }
    if (-not [string]::IsNullOrWhiteSpace($dirty)) {
        throw "The working tree changed after preflight (git status is not empty). Start a new run."
    }
}

function Invoke-Preflight([string]$Dir, [string]$Repo) {
    if (Test-Path $Dir) { throw "Run directory $Dir already exists. A run never reuses a directory; delete it or pass a new -RunDir." }
    $p = Get-RunPaths $Dir
    New-Item -ItemType Directory -Force -Path $p.RunDir, $p.DataDir, $p.CasesDir, $p.EnvDir, $p.StackDir, $p.Preflight | Out-Null
    New-Item -ItemType Directory -Force -Path (Join-Path $p.DataDir 'secrets') | Out-Null

    # Parse gate: every .ps1 in the package must parse before anything else happens. The parser stops at the first error,
    # so this is the only check that sees them all.
    $parse = Test-PackageParses $PSScriptRoot
    if (-not $parse.Ok) {
        $lines = @($parse.Problems | ForEach-Object { "  $($_.file):$($_.line):$($_.column)  $($_.message)" })
        $lines | Set-Content -Path (Join-Path $Dir 'preflight\parse-errors.log') -Encoding UTF8
        throw ("The package does not parse, so nothing was started. " + $parse.Problems.Count + " error(s):`n" + ($lines -join "`n"))
    }

    # The run id is the evidence directory's own name, taken from it rather than generated a second time. Generating it
    # here as well is how one run ended up printed as ghc3 and stored under rmkp: two ids, and nothing tying the folder to
    # the run that wrote it. One id, generated once by the caller, used everywhere.
    $runId = Split-Path -Leaf $Dir
    $repoState = Get-RepoState $Repo
    if (-not $repoState.clean) {
        throw "The working tree has uncommitted changes, so the run would not be evidence for one SHA. Commit or stash first. git status: $($repoState.source_diff)"
    }

    # Port refusals are recorded as evidence, not just enforced: the challenge is what proves the guard is live. A guard
    # that fails its own challenge stops the run, because every later guarantee rests on it.
    $refusalLog = New-Object System.Collections.Generic.List[string]
    foreach ($port in $script:RefusedPorts) {
        try {
            Assert-RefusedPort -Port $port -What 'challenge'
            $refusalLog.Add("$port NOT refused - guard failure")
            $refusalLog | Set-Content -Path (Join-Path $p.Preflight 'refusals.log') -Encoding UTF8
            throw "The refused-port guard did not refuse port $port. Every isolation claim in this package rests on that guard, so the run stops here. Evidence: preflight\refusals.log"
        } catch {
            if ($_.Exception.Message -match 'guard did not refuse') { throw }
            $refusalLog.Add("$port refused: $($_.Exception.Message)")
        }
    }
    $refusalLog | Set-Content -Path (Join-Path $p.Preflight 'refusals.log') -Encoding UTF8

    $resolved = [ordered]@{}
    foreach ($k in @('Postgres','Redis','Api','Web','Storage')) {
        $candidate = $Ports[$k]
        Assert-RefusedPort -Port $candidate -What $k
        if (-not (Test-PortFree -Port $candidate)) {
            throw "Port $candidate for $k is already in use. The runner never stops an existing service to free a port (wp-01/plan.md). Choose another with -Ports @{ $k = <port> }."
        }
        $resolved[$k.ToLower()] = $candidate
    }

    $composeSupport = Test-ComposeOverrideSupport
    if ($composeSupport.Missing) {
        throw "Docker is not installed or not on PATH. This package needs Docker Desktop with the WSL 2 backend; install it, start it, and run preflight again. Nothing was started."
    }
    if (-not $composeSupport.Ok) {
        throw "Docker Compose $($composeSupport.Version) is too old: this runner needs Compose 2.24 or newer, because the generated override uses '!override' to keep the base compose files' env_file (deploy/.env) out of the run. Update Docker Desktop."
    }

    # Host inventory, best effort: the proof target is Windows, but preflight has to be runnable anywhere so the parse and
    # the port guards can be checked without one.
    $os = $null; $cpu = $null; $disk = $null
    try { $os = Get-CimInstance Win32_OperatingSystem } catch { }
    try { $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1 } catch { }
    try { $disk = Get-PSDrive -Name ($Repo.Substring(0,1)) -ErrorAction SilentlyContinue } catch { }
    $dockerVersion = $(if (Test-DockerPresent) { (& docker version --format '{{.Server.Version}}' 2>&1 | Out-String).Trim() } else { 'not installed' })
    $wslVersion = $(if (Get-Command wsl -ErrorAction SilentlyContinue) { (& wsl --version 2>&1 | Out-String).Trim() } else { 'not installed' })

    $manifest = [ordered]@{
        run_id          = $runId
        sha             = $repoState.sha
        source_diff     = $repoState.source_diff
        started_at      = $repoState.recorded_at
        owner_email     = 'owner@proof.local'
        ports           = $resolved
        refused_ports   = $script:RefusedPorts
        repo_root       = (Resolve-Path $Repo).Path
        compose_version = $composeSupport.Version
        env_model       = 'APP_ENV=staging, NODE_ENV=production, ALLOW_LOCAL_ORIGINS=true, COOKIE_SECURE=false; the run env file is the only env_file the services read (!override replaces deploy/.env)'
        tls             = 'none - loopback HTTP only, and COOKIE_SECURE=false because of it. The proof does not evidence private HTTPS, secure-cookie transport or anything a TLS terminator would do'
        cases           = $script:CaseOrder
        host            = [ordered]@{
            os_caption    = $(if ($os) { $os.Caption } else { [System.Runtime.InteropServices.RuntimeInformation]::OSDescription })
            os_version    = $(if ($os) { $os.Version } else { [System.Environment]::OSVersion.Version.ToString() })
            os_build      = $(if ($os) { $os.BuildNumber } else { $null })
            cpu           = $(if ($cpu) { $cpu.Name } else { $null })
            cores         = $(if ($cpu) { $cpu.NumberOfCores } else { $null })
            logical       = $(if ($cpu) { $cpu.NumberOfLogicalProcessors } else { $null })
            ram_gb        = $(if ($os) { [math]::Round($os.TotalVisibleMemorySize / 1MB, 1) } else { $null })
            disk_free_gb  = $(if ($disk) { [math]::Round($disk.Free / 1GB, 1) } else { $null })
            docker_server = $dockerVersion
            wsl           = $wslVersion
            powershell    = $PSVersionTable.PSVersion.ToString()
        }
    }
    $manifest | ConvertTo-Json -Depth 8 | Set-Content -Path $p.Manifest -Encoding UTF8

    $preflight = [ordered]@{
        run_id        = $runId
        sha           = $repoState.sha
        refused_ports = $script:RefusedPorts
        ports         = $resolved
        checks        = @(
            (New-Assertion 'working tree clean' $repoState.clean 'empty git status' $repoState.source_diff),
            (New-Assertion 'docker server reachable' (-not [string]::IsNullOrWhiteSpace($dockerVersion) -and $dockerVersion -notmatch 'error') 'a version string' $dockerVersion),
            (New-Assertion 'compose supports !override (2.24 or newer)' $composeSupport.Ok '2.24 or newer' $composeSupport.Version),
            (New-Assertion 'chosen ports are free' $true 'all free' ($resolved.Keys -join ', '))
        )
        at = (Get-Date).ToUniversalTime().ToString('o')
    }
    Write-Evidence (Join-Path $p.Preflight 'iso-preflight.json') $preflight
    # Read the manifest back and prove the three names agree before anything is printed as a success.
    $written = Get-Content -Path $p.Manifest -Raw | ConvertFrom-Json
    $dirName = Split-Path -Leaf $Dir
    if ($written.run_id -ne $dirName -or $runId -ne $dirName) {
        throw "The run identity does not hold: manifest run_id is '$($written.run_id)', the directory is '$dirName', the run in hand is '$runId'. Evidence that cannot be matched to its run is not evidence, so the run stops here."
    }
    Add-Content -Path (Join-Path $p.Preflight 'run-identity.txt') -Value ("run_id=$($written.run_id)`ndirectory=$dirName`nmanifest_sha=$($written.sha)`nmatch=true")
    Write-Host "preflight ok · run $runId · sha $($repoState.sha)"
    Write-Host "evidence: $($p.RunDir)"
    return $p.RunDir
}

function Invoke-Start([string]$Dir, [string]$Repo, [switch]$SkipBuild) {
    $ctx = Get-CaseContext -Dir $Dir -Repo $Repo
    Assert-SameSha $ctx
    New-RunEnv $ctx | Out-Null
    New-ComposeOverride $ctx | Out-Null
    # Explicit service list, as the e2e stack does: it keeps the base file's `backup` sidecar (which mounts a shared
    # named volume and runs on a schedule) out of the proof. POC-023 takes its own dump.
    $up = @('up','-d','--wait')
    if (-not $SkipBuild) { $up += '--build' }
    $up += @('api','worker','web','postgres','redis','minio')
    Invoke-Compose $ctx $up | Out-Null
    Invoke-Compose $ctx @('run','--rm','migrate') | Out-Null
    $bootstrap = @(
        'exec','-T','api','node','dist/cli/bootstrap.js',
        '--org-name','Proof Clinic','--country','EG','--timezone','Africa/Cairo','--currency','EGP',
        '--branch-name','Main','--owner-email',$ctx.OwnerEmail,'--owner-first-name','Proof','--owner-last-name','Owner',
        '--owner-is-provider'
    )
    Invoke-Compose $ctx $bootstrap | Out-Null
    $health = Invoke-Api -Session (New-ApiSession $ctx.BaseUrl) -Method 'GET' -Path '/health/ready'
    Write-Evidence (Join-Path $Dir 'stack\readiness.json') ([ordered]@{
        status = $health.Status; body = $health.Body; at = (Get-Date).ToUniversalTime().ToString('o')
    })
    if ($health.Status -ne 200) { throw "The stack started but /health/ready answered $($health.Status). Evidence: stack\readiness.json. Nothing was run." }
    Write-Host "stack ready on $($ctx.BaseUrl)"
}

function Invoke-Run([string]$Dir, [string]$Repo, [switch]$AllowFirewallChanges) {
    $ctx = Get-CaseContext -Dir $Dir -Repo $Repo
    $ctx.Firewall = [bool]$AllowFirewallChanges
    Assert-SameSha $ctx
    $ctx.OwnerPassword = (Get-Content -Path (Join-Path $ctx.DataDir 'secrets\owner-password') -Raw).Trim()
    $results = New-Object System.Collections.Generic.List[object]
    $stoppedAt = $null
    foreach ($caseId in $script:CaseOrder) {
        if ($stoppedAt) { break }
        $caseDir = Join-Path $ctx.CasesDir $caseId
        New-Item -ItemType Directory -Force -Path $caseDir, (Join-Path $caseDir 'artifacts') | Out-Null
        $file = Join-Path $PSScriptRoot "cases\$caseId.ps1"
        if (-not (Test-Path $file)) {
            $result = New-CaseResult -Id $caseId -Status 'not_implemented' -Note 'No implementation in this package yet. See README.md, "What is still missing".'
        } else {
            . $file
            try {
                $result = Invoke-Wp01Case -Ctx $ctx
            } catch {
                $result = New-CaseResult -Id $caseId -Status 'fail' -Note ("The case threw: " + $_.Exception.Message)
            }
        }
        $result['evidence_dir'] = $caseDir
        Write-Evidence (Join-Path $caseDir 'result.json') $result
        $results.Add($result)
        Write-Host ("$caseId  " + $result.status)
        if ($result.status -eq 'fail' -or $result.status -eq 'inconclusive') {
            $firstBad = @($result.assertions | Where-Object { $_.ok -eq $false }) | Select-Object -First 1
            if ($firstBad) { Write-Host ("  first failed assertion: " + $firstBad.name + " · expected " + $firstBad.expected + " · actual " + $firstBad.actual) }
            $stoppedAt = $caseId
        }
    }
    $partial = @($results | Where-Object { $_.status -eq 'partial' })
    $summary = [ordered]@{ run_id = $ctx.RunId; sha = $ctx.Sha; stopped_at = $stoppedAt; partial_cases = @($partial | ForEach-Object { $_.case }); cases = $results }
    Write-Evidence (Join-Path $Dir 'cases\_summary.json') $summary
    if ($stoppedAt) {
        $script:ExitCode = 1
        Write-Host "stopped at $stoppedAt - the design requires a stop on the first failure"
    } elseif ($partial.Count -gt 0) {
        # Exit 2 is a distinct signal: every implemented case passed, but at least one case has a half that was not run.
        $script:ExitCode = 2
        Write-Host ("partial: " + (($partial | ForEach-Object { $_.case }) -join ', ') + " - automated half passed, the other half was not run")
    }
    return $summary
}

function Invoke-Stop([string]$Dir, [string]$Repo, [switch]$AllowFirewallChanges) {
    $ctx = Get-CaseContext -Dir $Dir -Repo $Repo
    $ctx.Firewall = [bool]$AllowFirewallChanges
    Restore-Isolation $ctx | Out-Null
    Invoke-Compose $ctx @('down','-v','--remove-orphans') -AllowFailure | Out-Null
    $ps = (& docker ps -a --filter "label=com.docker.compose.project=$($ctx.ProjectName)" --format '{{.Names}}' 2>&1 | Out-String).Trim()
    $vols = (& docker volume ls --filter "label=com.docker.compose.project=$($ctx.ProjectName)" --format '{{.Name}}' 2>&1 | Out-String).Trim()
    $nets = (& docker network ls --filter "label=com.docker.compose.project=$($ctx.ProjectName)" --format '{{.Name}}' 2>&1 | Out-String).Trim()
    $fw = ''
    if ($ctx.Firewall) {
        $fw = (& netsh advfirewall firewall show rule name=all 2>&1 | Select-String 'WP01-' | Out-String).Trim()
    }
    $residue = [ordered]@{
        containers = $ps; volumes = $vols; networks = $nets
        firewall_rules = $(if ($ctx.Firewall) { $fw } else { 'not checked: this run never asked for firewall changes, so it never made any' })
        at = (Get-Date).ToUniversalTime().ToString('o')
    }
    Write-Evidence (Join-Path $Dir 'teardown\residue.json') $residue
    if ($ps -or $vols -or $nets -or $fw) {
        $script:ExitCode = 1
        Write-Host 'RESIDUE FOUND - see teardown\residue.json'
    } else {
        Write-Host 'teardown clean: no container, volume, network or firewall rule from this run remains'
    }
}

function Invoke-Report([string]$Dir) {
    $summaryPath = Join-Path $Dir 'cases\_summary.json'
    if (-not (Test-Path $summaryPath)) { throw "No case summary in $Dir; run -Action run first." }
    $summary = Get-Content -Path $summaryPath -Raw | ConvertFrom-Json
    $manifest = Get-Content -Path (Join-Path $Dir 'manifest.json') -Raw | ConvertFrom-Json
    $md = New-Object System.Collections.Generic.List[string]
    $md.Add("# WP-01 functional run $($summary.run_id)")
    $md.Add('')
    $md.Add("SHA under test: ``$($summary.sha)``  ")
    $md.Add("Host: $($manifest.host.os_caption) $($manifest.host.os_build) · $($manifest.host.cpu) · $($manifest.host.ram_gb) GB  ")
    $md.Add("Environment: $($manifest.env_model)  ")
    $partialNames = @($summary.partial_cases)
    $md.Add("Stopped at: $(if ($summary.stopped_at) { $summary.stopped_at } else { 'no stop - every case that ran reached its end' })")
    $md.Add("Partial: $(if ($partialNames.Count -gt 0) { ($partialNames -join ', ') + ' - automated half passed, the other half was NOT run' } else { 'none' })")
    $md.Add('')
    $md.Add('| Case | Status | Note |')
    $md.Add('|---|---|---|')
    foreach ($c in $summary.cases) {
        $note = ($c.note -replace '\|','/')
        $md.Add("| $($c.case) | $($c.status) | $note |")
    }
    $md.Add('')
    $md.Add('A case with status partial has an automated half that passed and a half that was not run; both parts are listed in its result.json. It is not a pass.')
    $md.Add('A case with status not_implemented has no implementation in this package and is not evidence of anything. A pass is evidence only for the SHA above, on the host above, under the environment line above.')
    $md -join "`n" | Set-Content -Path (Join-Path $Dir 'summary.md') -Encoding UTF8

    # The zip is the artefact that travels, so the run's secrets do not go with it.
    $excluded = @()
    $files = New-Object System.Collections.Generic.List[object]
    foreach ($f in Get-ChildItem -Path $Dir -Recurse -File) {
        $rel = $f.FullName.Substring($Dir.Length).TrimStart('\')
        $isSecret = ($rel -ieq 'env\run.env') -or ($rel -like 'stack\data\secrets\*') -or ($rel -like 'stack\data\postgres\*') -or ($rel -like 'stack\data\redis\*') -or ($rel -like 'stack\data\minio\*') -or ($rel -like 'stack\data\uploads\*')
        if ($isSecret) { $excluded += $rel; continue }
        $files.Add($f)
    }
    $excluded | Set-Content -Path (Join-Path $Dir 'EXCLUDED-FROM-ZIP.txt') -Encoding UTF8
    $zip = Join-Path (Split-Path -Parent $Dir) ("{0}-evidence.zip" -f (Split-Path -Leaf $Dir))
    if (Test-Path $zip) { Remove-Item $zip -Force }
    $zipItems = @($files | ForEach-Object { $_.FullName })
    $zipItems += (Join-Path $Dir 'EXCLUDED-FROM-ZIP.txt')
    Compress-Archive -Path $zipItems -DestinationPath $zip -CompressionLevel Optimal
    Write-Host "summary: $(Join-Path $Dir 'summary.md')"
    Write-Host "evidence zip: $zip"
    Write-Host "excluded from the zip (secrets and data roots): $($excluded.Count) paths, listed in EXCLUDED-FROM-ZIP.txt"
}

# ---- dispatch ---------------------------------------------------------------------------------------------------
function Get-LatestRunDir {
    $runs = Get-RunRoot 'wp01-runs'
    if (-not (Test-Path $runs)) { return $null }
    return (Get-ChildItem $runs -Directory | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}

switch ($Action) {
    'preflight' {
        # An explicit -RunDir is honoured and must not already exist. Without one, every preflight starts a new run
        # directory: the second run on a machine must not be blocked by the first one's evidence.
        if ($RunDir) {
            if (Test-Path $RunDir) { throw "Run directory $RunDir already exists. A run never reuses a directory; delete it or pass a new -RunDir." }
            Invoke-Preflight -Dir $RunDir -Repo $RepoRoot | Out-Null
        } else {
            $dir = Join-Path (Get-RunRoot 'wp01-runs') (New-RunId)
            Invoke-Preflight -Dir $dir -Repo $RepoRoot | Out-Null
        }
    }
    'start' {
        $dir = if ($RunDir) { $RunDir } else { Get-LatestRunDir }
        if (-not $dir) { throw 'No run directory. Run -Action preflight first, or pass -RunDir.' }
        Invoke-Start -Dir $dir -Repo $RepoRoot -SkipBuild:$SkipBuild
    }
    'run' {
        $dir = if ($RunDir) { $RunDir } else { Get-LatestRunDir }
        if (-not $dir) { throw 'No run directory. Run -Action preflight first, or pass -RunDir.' }
        Invoke-Run -Dir $dir -Repo $RepoRoot -AllowFirewallChanges:$AllowFirewallChanges | Out-Null
    }
    'stop' {
        $dir = if ($RunDir) { $RunDir } else { Get-LatestRunDir }
        if (-not $dir) { throw 'No run directory to stop.' }
        Invoke-Stop -Dir $dir -Repo $RepoRoot -AllowFirewallChanges:$AllowFirewallChanges
    }
    'report' {
        $dir = if ($RunDir) { $RunDir } else { Get-LatestRunDir }
        if (-not $dir) { throw 'No run directory to report on.' }
        Invoke-Report -Dir $dir
    }
    'all' {
        $dir = if ($RunDir) { $RunDir } else { Join-Path (Get-RunRoot 'wp01-runs') (New-RunId) }
        Invoke-Preflight -Dir $dir -Repo $RepoRoot | Out-Null
        try {
            Invoke-Start -Dir $dir -Repo $RepoRoot -SkipBuild:$SkipBuild
            Invoke-Run -Dir $dir -Repo $RepoRoot -AllowFirewallChanges:$AllowFirewallChanges | Out-Null
        } finally {
            Invoke-Stop -Dir $dir -Repo $RepoRoot -AllowFirewallChanges:$AllowFirewallChanges
        }
        Invoke-Report -Dir $dir
    }
}

exit $script:ExitCode
