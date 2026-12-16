<#
.SYNOPSIS
  WP-01 functional run package (POC-001 to POC-023) for a Windows 11 host with Docker Desktop and WSL 2.

.DESCRIPTION
  Five actions, in order: preflight, start, run, stop, report. `-Action all` does all five and stops at the first failure.
  Read README.md first: it says what is automated, what is not, and where elevation appears.

  Nothing here has been executed. A run is evidence for the SHA it records and nothing else.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)]
    [ValidateSet('preflight','start','run','stop','report','all')]
    [string]$Action,

    [string]$RunDir,
    [string]$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..\..')).Path,
    [hashtable]$Ports = @{ Postgres = 15432; Redis = 16379; Api = 18080; Web = 18000; Storage = 19000 },
    [switch]$AllowFirewallChanges,
    [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\common.ps1')
. (Join-Path $PSScriptRoot 'lib\stack.ps1')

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

function Invoke-Preflight([string]$Dir, [string]$Repo) {
    if (Test-Path $Dir) { throw "Run directory $Dir already exists. A run never reuses a directory; delete it or pass a new -RunDir." }
    $p = Get-RunPaths $Dir
    New-Item -ItemType Directory -Force -Path $p.RunDir, $p.DataDir, $p.CasesDir, $p.EnvDir, $p.StackDir, $p.Preflight | Out-Null
    New-Item -ItemType Directory -Force -Path (Join-Path $p.DataDir 'secrets') | Out-Null

    $runId = New-RunId
    $repoState = Get-RepoState $Repo
    if (-not $repoState.clean) {
        throw "The working tree has uncommitted changes, so the run would not be evidence for one SHA. Commit or stash first. git status: $($repoState.source_diff)"
    }

    # Port refusals are recorded as evidence, not just enforced: the challenge is what proves the guard is live.
    $refusalLog = New-Object System.Collections.Generic.List[string]
    foreach ($port in $script:RefusedPorts) {
        try { Assert-RefusedPort -Port $port -What 'challenge' ; $refusalLog.Add("$port NOT refused - guard failure") }
        catch { $refusalLog.Add("$port refused: $($_.Exception.Message)") }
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

    $os = Get-CimInstance Win32_OperatingSystem
    $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
    $disk = Get-PSDrive -Name ($Repo.Substring(0,1)) -ErrorAction SilentlyContinue
    $dockerVersion = (& docker version --format '{{.Server.Version}}' 2>&1 | Out-String).Trim()
    $wslVersion = (& wsl --version 2>&1 | Out-String).Trim()

    $manifest = [ordered]@{
        run_id          = $runId
        sha             = $repoState.sha
        source_diff     = $repoState.source_diff
        started_at      = $repoState.recorded_at
        owner_email     = 'owner@proof.local'
        ports           = $resolved
        refused_ports   = $script:RefusedPorts
        repo_root       = (Resolve-Path $Repo).Path
        tls             = 'none - this package talks to the API over loopback HTTP; private HTTPS is not evidenced here'
        cases           = $script:CaseOrder
        host            = [ordered]@{
            os_caption    = $os.Caption
            os_version    = $os.Version
            os_build      = $os.BuildNumber
            cpu           = $cpu.Name
            cores         = $cpu.NumberOfCores
            logical       = $cpu.NumberOfLogicalProcessors
            ram_gb        = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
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
            (New-Assertion 'chosen ports are free' $true 'all free' ($resolved.Keys -join ', '))
        )
        at = (Get-Date).ToUniversalTime().ToString('o')
    }
    Write-Evidence (Join-Path $p.Preflight 'iso-preflight.json') $preflight
    Write-Host "preflight ok · run $runId · sha $($repoState.sha)"
    Write-Host "evidence: $($p.RunDir)"
    return $p.RunDir
}

function Invoke-Start([string]$Dir, [string]$Repo, [switch]$SkipBuild) {
    $ctx = Get-CaseContext -Dir $Dir -Repo $Repo
    New-RunEnv $ctx | Out-Null
    New-ComposeOverride $ctx | Out-Null
    $up = @('up','-d','--wait')
    if (-not $SkipBuild) { $up += '--build' }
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
        $line = "$caseId  $($result.status)"
        Write-Host $line
        if ($result.status -eq 'fail' -or $result.status -eq 'inconclusive') {
            $firstBad = @($result.assertions | Where-Object { $_.ok -eq $false }) | Select-Object -First 1
            if ($firstBad) { Write-Host ("  first failed assertion: " + $firstBad.name + " · expected " + $firstBad.expected + " · actual " + $firstBad.actual) }
            $stoppedAt = $caseId
        }
    }
    $summary = [ordered]@{ run_id = $ctx.RunId; sha = $ctx.Sha; stopped_at = $stoppedAt; cases = $results }
    Write-Evidence (Join-Path $Dir 'cases\_summary.json') $summary
    if ($stoppedAt) { Write-Host "stopped at $stoppedAt - the design requires a stop on the first failure" }
    return $summary
}

function Invoke-Stop([string]$Dir, [string]$Repo) {
    $ctx = Get-CaseContext -Dir $Dir -Repo $Repo
    Invoke-Compose $ctx @('down','-v','--remove-orphans') -AllowFailure | Out-Null
    $ps = (& docker ps -a --filter "label=com.docker.compose.project=$($ctx.ProjectName)" --format '{{.Names}}' 2>&1 | Out-String).Trim()
    $vols = (& docker volume ls --filter "label=com.docker.compose.project=$($ctx.ProjectName)" --format '{{.Name}}' 2>&1 | Out-String).Trim()
    $nets = (& docker network ls --filter "label=com.docker.compose.project=$($ctx.ProjectName)" --format '{{.Name}}' 2>&1 | Out-String).Trim()
    $fw = ''
    if ($ctx.Firewall) { $fw = (& netsh advfirewall firewall show rule name=all 2>&1 | Select-String 'WP01-' | Out-String).Trim() }
    $residue = [ordered]@{ containers = $ps; volumes = $vols; networks = $nets; firewall_rules = $fw; at = (Get-Date).ToUniversalTime().ToString('o') }
    Write-Evidence (Join-Path $Dir 'teardown\residue.json') $residue
    if ($ps -or $vols -or $nets -or $fw) { Write-Host 'RESIDUE FOUND - see teardown\residue.json' } else { Write-Host 'teardown clean: no container, volume, network or firewall rule from this run remains' }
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
    $md.Add("Stopped at: $(if ($summary.stopped_at) { $summary.stopped_at } else { 'no stop - every implemented case passed' })")
    $md.Add('')
    $md.Add('| Case | Status | Note |')
    $md.Add('|---|---|---|')
    foreach ($c in $summary.cases) {
        $note = ($c.note -replace '\|','/')
        $md.Add("| $($c.case) | $($c.status) | $note |")
    }
    $md.Add('')
    $md.Add('A case with status not_implemented has no implementation in this package and is not evidence of anything. A pass is evidence only for the SHA above, on the host above.')
    $md -join "`n" | Set-Content -Path (Join-Path $Dir 'summary.md') -Encoding UTF8
    $zip = Join-Path (Split-Path -Parent $Dir) ("{0}-evidence.zip" -f (Split-Path -Leaf $Dir))
    if (Test-Path $zip) { Remove-Item $zip -Force }
    Compress-Archive -Path (Join-Path $Dir '*') -DestinationPath $zip -CompressionLevel Optimal
    Write-Host "summary: $(Join-Path $Dir 'summary.md')"
    Write-Host "evidence zip: $zip"
}

# ---- dispatch ---------------------------------------------------------------------------------------------------
$existing = $null
if ($RunDir) { $existing = $RunDir } else {
    $runs = Join-Path $env:USERPROFILE 'wp01-runs'
    if (Test-Path $runs) { $existing = (Get-ChildItem $runs -Directory | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName }
}

switch ($Action) {
    'preflight' {
        $dir = $existing
        if ($dir -and (Test-Path $dir)) { throw "A run directory already exists ($dir). Pass a fresh -RunDir to start a new run." }
        $dir = Join-Path (Join-Path $env:USERPROFILE 'wp01-runs') (New-RunId)
        Invoke-Preflight -Dir $dir -Repo $RepoRoot | Out-Null
    }
    'start' {
        if (-not $existing) { throw 'No run directory. Run -Action preflight first, or pass -RunDir.' }
        Invoke-Start -Dir $existing -Repo $RepoRoot -SkipBuild:$SkipBuild
    }
    'run' {
        if (-not $existing) { throw 'No run directory. Run -Action preflight first, or pass -RunDir.' }
        Invoke-Run -Dir $existing -Repo $RepoRoot -AllowFirewallChanges:$AllowFirewallChanges | Out-Null
    }
    'stop' {
        if (-not $existing) { throw 'No run directory to stop.' }
        Invoke-Stop -Dir $existing -Repo $RepoRoot
    }
    'report' {
        if (-not $existing) { throw 'No run directory to report on.' }
        Invoke-Report -Dir $existing
    }
    'all' {
        $dir = Join-Path (Join-Path $env:USERPROFILE 'wp01-runs') (New-RunId)
        Invoke-Preflight -Dir $dir -Repo $RepoRoot | Out-Null
        try {
            Invoke-Start -Dir $dir -Repo $RepoRoot -SkipBuild:$SkipBuild
            Invoke-Run -Dir $dir -Repo $RepoRoot -AllowFirewallChanges:$AllowFirewallChanges | Out-Null
        } finally {
            Invoke-Stop -Dir $dir -Repo $RepoRoot
        }
        Invoke-Report -Dir $dir
    }
}
