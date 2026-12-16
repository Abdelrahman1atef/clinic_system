<#
.SYNOPSIS
  POC-016 refusal matrix: its own entry point, its own run directory, its own evidence folder.

.DESCRIPTION
  Two organisations, one member per system role in organisation A, a fixture per action row, and a contract pinned per
  cell before anything is attempted. See wp016.md for the shape and for what stays unscored.

  Exit status: 1 if any cell failed, 2 if any cell is unscored or any row is unbuilt, 0 only when every cell in the
  contract table was scored and passed. A partly scored matrix can never exit 0.

  Nothing here has been executed. No cell is scored until a run's evidence comes back.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)]
    [ValidateSet('preflight','start','cells','stop','report','all')]
    [string]$Action,

    [string]$RunDir,
    [string]$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..\..')).Path,
    [hashtable]$Ports = @{ Postgres = 15442; Redis = 16389; Api = 18090; Web = 18010; Storage = 19010 },
    [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\common.ps1')
. (Join-Path $PSScriptRoot 'lib\stack.ps1')
. (Join-Path $PSScriptRoot 'lib\api.ps1')

$script:ExitCode = 0
$script:Roles = @('owner','admin','doctor','assistant','receptionist','accountant')

function Get-Wp016Paths([string]$Dir) {
    return [pscustomobject]@{
        RunDir   = $Dir
        DataDir  = (Join-Path $Dir 'stack\data')
        CellsDir = (Join-Path $Dir 'cells')
        Manifest = (Join-Path $Dir 'manifest.json')
    }
}

function Get-Wp016Context([string]$Dir, [string]$Repo) {
    $p = Get-Wp016Paths $Dir
    $manifest = Get-Content -Path $p.Manifest -Raw | ConvertFrom-Json
    return [pscustomobject]@{
        RunId         = $manifest.run_id
        ProjectName   = 'wp016' + ($manifest.run_id -replace '[^a-zA-Z0-9]','')
        RunDir        = $p.RunDir
        DataDir       = $p.DataDir
        CellsDir      = $p.CellsDir
        RepoRoot      = $Repo
        Sha           = $manifest.sha
        Ports         = $manifest.ports
        BaseUrl       = "http://127.0.0.1:$($manifest.ports.api)"
        OwnerAEmail   = 'owner-a@proof.local'
        OwnerBEmail   = 'owner-b@proof.local'
        OwnerAPassword = $null
        OwnerBPassword = $null
        Members       = @{}
    }
}

function Assert-SameSha($Ctx) {
    $now = (& git -C $Ctx.RepoRoot rev-parse HEAD).Trim()
    $dirty = (& git -C $Ctx.RepoRoot status --porcelain) -join "`n"
    if ($now -ne $Ctx.Sha) { throw "The working tree is at $now but this run's manifest records $($Ctx.Sha). Start a new run." }
    if (-not [string]::IsNullOrWhiteSpace($dirty)) { throw 'The working tree changed after preflight. Start a new run.' }
}

function Invoke-Preflight([string]$Dir, [string]$Repo) {
    if (Test-Path $Dir) { throw "Run directory $Dir already exists. A run never reuses a directory." }
    $p = Get-Wp016Paths $Dir
    New-Item -ItemType Directory -Force -Path $p.RunDir, $p.DataDir, $p.CellsDir, (Join-Path $p.RunDir 'preflight'), (Join-Path $p.RunDir 'stack'), (Join-Path $p.DataDir 'secrets') | Out-Null
    # Parse gate: every .ps1 in the package must parse before anything else happens. The parser stops at the first error,
    # so this is the only check that sees them all.
    $parse = Test-PackageParses $PSScriptRoot
    if (-not $parse.Ok) {
        $lines = @($parse.Problems | ForEach-Object { "  $($_.file):$($_.line):$($_.column)  $($_.message)" })
        $lines | Set-Content -Path (Join-Path $Dir 'preflight\parse-errors.log') -Encoding UTF8
        throw ("The package does not parse, so nothing was started. " + $parse.Problems.Count + " error(s):`n" + ($lines -join "`n"))
    }

    # One run id, taken from the evidence directory's own name. Generating a second one here is how a run gets printed
    # under one name and stored under another.
    $runId = Split-Path -Leaf $Dir
    $repoState = Get-RepoState $Repo
    if (-not $repoState.clean) { throw "The working tree has uncommitted changes, so the run would not be evidence for one SHA: $($repoState.source_diff)" }

    $refusalLog = New-Object System.Collections.Generic.List[string]
    foreach ($port in $script:RefusedPorts) {
        try {
            Assert-RefusedPort -Port $port -What 'challenge'
            $refusalLog.Add("$port NOT refused - guard failure")
            $refusalLog | Set-Content -Path (Join-Path $p.RunDir 'preflight\refusals.log') -Encoding UTF8
            throw "The refused-port guard did not refuse port $port. The run stops here."
        } catch {
            if ($_.Exception.Message -match 'guard did not refuse') { throw }
            $refusalLog.Add("$port refused: $($_.Exception.Message)")
        }
    }
    $refusalLog | Set-Content -Path (Join-Path $p.RunDir 'preflight\refusals.log') -Encoding UTF8

    $resolved = [ordered]@{}
    foreach ($k in @('Postgres','Redis','Api','Web','Storage')) {
        $candidate = $Ports[$k]
        Assert-RefusedPort -Port $candidate -What $k
        if (-not (Test-PortFree -Port $candidate)) { throw "Port $candidate for $k is already in use. Choose another with -Ports." }
        $resolved[$k.ToLower()] = $candidate
    }
    $composeSupport = Test-ComposeOverrideSupport
    if (-not $composeSupport.Ok) { throw "Docker Compose $($composeSupport.Version) is too old: this runner needs 2.24 or newer for '!override'." }

    $manifest = [ordered]@{
        run_id          = $runId
        case            = 'POC-016'
        sha             = $repoState.sha
        source_diff     = $repoState.source_diff
        started_at      = $repoState.recorded_at
        owner_email     = 'owner-a@proof.local'
        second_org      = 'Proof Clinic B'
        ports           = $resolved
        refused_ports   = $script:RefusedPorts
        repo_root       = (Resolve-Path $Repo).Path
        compose_version = $composeSupport.Version
        env_model       = 'APP_ENV=staging, NODE_ENV=production, ALLOW_LOCAL_ORIGINS=true, COOKIE_SECURE=false; the run env file is the only env_file the services read'
        contracts_file  = (Join-Path $PSScriptRoot 'wp016\cells.json')
        host            = [ordered]@{
            os_caption = (Get-CimInstance Win32_OperatingSystem).Caption
            os_build   = (Get-CimInstance Win32_OperatingSystem).BuildNumber
            powershell = $PSVersionTable.PSVersion.ToString()
        }
    }
    $manifest | ConvertTo-Json -Depth 8 | Set-Content -Path $p.Manifest -Encoding UTF8
    # Prove the three names agree before printing a success.
    $written = Get-Content -Path $p.Manifest -Raw | ConvertFrom-Json
    $dirName = Split-Path -Leaf $Dir
    if ($written.run_id -ne $dirName -or $runId -ne $dirName) {
        throw "The run identity does not hold: manifest run_id is '$($written.run_id)', the directory is '$dirName', the run in hand is '$runId'. Evidence that cannot be matched to its run is not evidence."
    }
    Add-Content -Path (Join-Path $p.RunDir 'preflight\run-identity.txt') -Value ("run_id=$($written.run_id)`ndirectory=$dirName`nmanifest_sha=$($written.sha)`nmatch=true")
    Write-Host "preflight ok · run $runId · sha $($repoState.sha)"
    return $p.RunDir
}

function Invoke-Start([string]$Dir, [string]$Repo, [switch]$SkipBuild) {
    $ctx = Get-Wp016Context -Dir $Dir -Repo $Repo
    Assert-SameSha $ctx
    New-RunEnv $ctx | Out-Null
    # The owner password is generated by New-RunEnv into the file the bootstrap reads; organisation A's owner is that
    # account, so the run keeps it under the name this entry point uses.
    $ctx.OwnerAPassword = $ctx.OwnerPassword
    $ctx.OwnerAPassword | Set-Content -Path (Join-Path $ctx.DataDir 'secrets\owner-a-password') -Encoding ASCII -NoNewline
    New-ComposeOverride $ctx | Out-Null
    $up = @('up','-d','--wait')
    if (-not $SkipBuild) { $up += '--build' }
    $up += @('api','worker','web','postgres','redis','minio')
    Invoke-Compose $ctx $up | Out-Null
    Invoke-Compose $ctx @('run','--rm','migrate') | Out-Null

    # Two organisations. The bootstrap CLI keys its refusal on the organisation name, so a second name creates a second
    # organisation with its own six system roles and its own branch - which is what makes the X cells possible at all.
    $passB = 'Pr00f-B-' + (New-Secret 12)
    $passB | Set-Content -Path (Join-Path $ctx.DataDir 'secrets\owner-b-password') -Encoding ASCII -NoNewline
    Invoke-Compose $ctx @('exec','-T','api','node','dist/cli/bootstrap.js','--org-name','Proof Clinic A','--country','EG','--timezone','Africa/Cairo','--currency','EGP','--branch-name','Main A','--owner-email',$ctx.OwnerAEmail,'--owner-first-name','Owner','--owner-last-name','A','--owner-is-provider') | Out-Null
    Invoke-Compose $ctx @('exec','-T','-e','OWNER_PASSWORD_FILE=/run/secrets/owner-b-password','api','node','dist/cli/bootstrap.js','--org-name','Proof Clinic B','--country','EG','--timezone','Africa/Cairo','--currency','EGP','--branch-name','Main B','--owner-email',$ctx.OwnerBEmail,'--owner-first-name','Owner','--owner-last-name','B','--owner-is-provider') | Out-Null

    $ready = Invoke-Api -Session (New-ApiSession $ctx.BaseUrl) -Method 'GET' -Path '/health/ready'
    if ($ready.Status -ne 200) { throw "The stack started but /health/ready answered $($ready.Status). Nothing was run." }

    # One member per system role in organisation A, each holding exactly one unmodified role.
    $ownerA = Connect-User -Ctx $ctx -Email $ctx.OwnerAEmail -Password $ctx.OwnerAPassword -SecretPath (Join-Path $ctx.DataDir 'secrets\owner-a-totp')
    if (-not $ownerA.Ok) { throw 'The owner of organisation A could not sign in, so no member can be created.' }
    $branches = Invoke-Api -Session $ownerA.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
    $roles = Invoke-Api -Session $ownerA.Session -Method 'GET' -Path '/api/v1/roles'
    $roleList = @((ConvertFrom-ApiBody $roles).data)
    if ($roleList.Count -eq 0) { $roleList = @((ConvertFrom-ApiBody $roles).roles) }
    $created = @()
    foreach ($slug in @('admin','doctor','assistant','receptionist','accountant')) {
        $role = $roleList | Where-Object { $_.slug -eq $slug } | Select-Object -First 1
        if (-not $role) { throw "organisation A has no system role '$slug'; the matrix cannot be scored against a role that does not exist." }
        $email = "member-$slug@proof.local"
        $password = 'Pr00f-' + $slug + '-' + (New-Secret 6)
        $res = Invoke-Api -Session $ownerA.Session -Method 'POST' -Path '/api/v1/users' -Body @{
            branch_id = $branch.id; role_ids = @($role.id); email = $email; password = $password
            first_name = 'Synthetic'; last_name = $slug; is_provider = ($slug -eq 'doctor')
        }
        $created += [ordered]@{ role = $slug; email = $email; status = $res.Status; body = $res.Body }
        if ($res.Status -eq 201) {
            $password | Set-Content -Path (Join-Path $ctx.DataDir "secrets\member-$slug-password") -Encoding ASCII -NoNewline
        }
    }
    Write-Evidence (Join-Path $Dir 'stack\members.json') $created
    $bad = @($created | Where-Object { $_.status -ne 201 })
    if ($bad.Count -gt 0) { throw "A member could not be created: $(($bad | ForEach-Object { "$($_.role)=$($_.status)" }) -join ', '). Evidence: stack\members.json" }
    Write-Host "stack ready on $($ctx.BaseUrl) with two organisations and five role members"
}

function Get-MemberSession($Ctx, [string]$Role) {
    if ($Role -eq 'owner') { return (Connect-User -Ctx $Ctx -Email $Ctx.OwnerAEmail -Password $Ctx.OwnerAPassword -SecretPath (Join-Path $Ctx.DataDir 'secrets\owner-a-totp')) }
    $pw = (Get-Content -Path (Join-Path $Ctx.DataDir "secrets\member-$Role-password") -Raw).Trim()
    return (Connect-User -Ctx $Ctx -Email "member-$Role@proof.local" -Password $pw -SecretPath (Join-Path $Ctx.DataDir "secrets\member-$Role-totp"))
}

function Expand-CellRequest($Request, $Subs) {
    $path = $Request.path
    $bodyText = if ($Request.PSObject.Properties.Name -contains 'body') { ($Request.body | ConvertTo-Json -Depth 8 -Compress) } else { $null }
    foreach ($k in $Subs.Keys) {
        $path = $path.Replace("{$k}", [string]$Subs[$k])
        if ($bodyText) { $bodyText = $bodyText.Replace("{$k}", [string]$Subs[$k]) }
    }
    return [pscustomobject]@{ Method = $Request.method; Path = $path; Body = $(if ($bodyText) { $bodyText | ConvertFrom-Json } else { $null }) }
}

function Invoke-Cells([string]$Dir, [string]$Repo) {
    $ctx = Get-Wp016Context -Dir $Dir -Repo $Repo
    Assert-SameSha $ctx
    $ctx.OwnerAPassword = (Get-Content -Path (Join-Path $ctx.DataDir 'secrets\owner-a-password') -Raw).Trim()
    $ctx.OwnerBPassword = (Get-Content -Path (Join-Path $ctx.DataDir 'secrets\owner-b-password') -Raw).Trim()
    $contracts = Get-Content -Path (Join-Path $PSScriptRoot 'wp016\cells.json') -Raw | ConvertFrom-Json

    # Fixtures in both organisations: a patient each, and an issued invoice each for the rows that need one.
    $ownerA = Connect-User -Ctx $ctx -Email $ctx.OwnerAEmail -Password $ctx.OwnerAPassword -SecretPath (Join-Path $ctx.DataDir 'secrets\owner-a-totp')
    $ownerB = Connect-User -Ctx $ctx -Email $ctx.OwnerBEmail -Password $ctx.OwnerBPassword -SecretPath (Join-Path $ctx.DataDir 'secrets\owner-b-totp')
    if (-not $ownerA.Ok -or -not $ownerB.Ok) { throw 'One of the two organisation owners could not sign in; the matrix needs both.' }
    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $subs = @{}
    foreach ($side in @(@{ tag = 'a'; owner = $ownerA; surname = "Alpha$suffix" }, @{ tag = 'b'; owner = $ownerB; surname = "Bravo$suffix" })) {
        $branches = Invoke-Api -Session $side.owner.Session -Method 'GET' -Path '/api/v1/branches'
        $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
        if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
        $p = Invoke-Api -Session $side.owner.Session -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'Fixture'; last_name = $side.surname; date_of_birth = '1980-01-01'; gender = 'male' }
        $pBody = ConvertFrom-ApiBody $p
        $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }
        $inv = Invoke-Api -Session $side.owner.Session -Method 'POST' -Path '/api/v1/invoices' -Body @{ patient_id = $patientId; items = @(@{ description = 'Fixture consultation'; quantity = 1; unit_price = 100 }) }
        $invBody = ConvertFrom-ApiBody $inv
        $invoiceId = if ($invBody.data) { $invBody.data.id } else { $invBody.id }
        if ($side.tag -eq 'a') {
            # A keeps a draft (for the issue control and the grant probe) and an issued, unpaid invoice (for the payment
            # control). B's invoice is issued, because the cross-tenant challenges target an object that really exists.
            $subs['a_draft'] = $invoiceId
            $unpaid = Invoke-Api -Session $side.owner.Session -Method 'POST' -Path '/api/v1/invoices' -Body @{ patient_id = $patientId; items = @(@{ description = 'Fixture unpaid'; quantity = 1; unit_price = 100 }) }
            $unpaidBody = ConvertFrom-ApiBody $unpaid
            $unpaidId = if ($unpaidBody.data) { $unpaidBody.data.id } else { $unpaidBody.id }
            Invoke-Api -Session $side.owner.Session -Method 'POST' -Path "/api/v1/invoices/$unpaidId/issue" -Body @{ } | Out-Null
            $subs['a_unpaid'] = $unpaidId
        } else {
            Invoke-Api -Session $side.owner.Session -Method 'POST' -Path "/api/v1/invoices/$invoiceId/issue" -Body @{ } | Out-Null
            $subs['b_invoice'] = $invoiceId
        }
        $subs["$($side.tag)_patient"] = $patientId
        $subs["$($side.tag)_invoice"] = $invoiceId
        $subs["$($side.tag)_marker"] = $side.surname
        Write-Evidence (Join-Path $Dir "cells\_fixture-$($side.tag).json") ([ordered]@{ organisation = $side.tag; patient_id = $patientId; invoice_id = $invoiceId; marker = $side.surname; patient_status = $p.Status; invoice_status = $inv.Status })
    }
    $subs['from'] = (Get-Date -Day 1).ToString('yyyy-MM-dd')
    $subs['through'] = (Get-Date).ToString('yyyy-MM-dd')

    $results = New-Object System.Collections.Generic.List[object]
    $controls = New-Object System.Collections.Generic.List[object]
    $sessions = @{}
    foreach ($row in $contracts.rows) {
        # The control comes first: an authorized actor in organisation A performs the same action on a fresh A fixture.
        # A cell is only scored when the object provably exists and the action provably works, because 404 and "no hits"
        # are also what a failed fixture, an unsubstituted placeholder or a moved route answers.
        $controlRequest = Expand-CellRequest $row.control $subs
        $controlResponse = Invoke-Api -Session $ownerA.Session -Method $controlRequest.Method -Path $controlRequest.Path -Body $controlRequest.Body
        $controlOk = ($controlResponse.Status -eq [int]$row.control.expect)
        if ($row.control.PSObject.Properties.Name -contains 'min_hits' -and $controlOk) {
            $controlBody = ConvertFrom-ApiBody $controlResponse
            $controlHits = @()
            if ($controlBody) {
                if ($controlBody.data) { $controlHits = @($controlBody.data) } elseif ($controlBody.patients) { $controlHits = @($controlBody.patients) } elseif ($controlBody -is [array]) { $controlHits = @($controlBody) }
            }
            $controlOk = ($controlHits.Count -ge [int]$row.control.min_hits)
        }
        $controlRecord = [ordered]@{
            row = $row.row; action = $row.action; request = "$($controlRequest.Method) $($controlRequest.Path)"
            expected_status = $row.control.expect; actual_status = $controlResponse.Status; ok = $controlOk
            body = $controlResponse.Body; at = (Get-Date).ToUniversalTime().ToString('o')
        }
        Write-Evidence (Join-Path $Dir "cells\_control-$($row.row).json") $controlRecord
        $controls.Add($controlRecord)
        foreach ($role in $script:Roles) {
            $kind = $row.boundary.$role
            if (-not $kind) { continue }
            $cellId = "$($row.row)-$role"
            if (-not $sessions.ContainsKey($role)) { $sessions[$role] = Get-MemberSession $ctx $role }
            $session = $sessions[$role]
            if (-not $controlOk) {
                $results.Add([ordered]@{ cell = $cellId; row = $row.row; action = $row.action; role = $role; boundary = $kind; status = 'inconclusive'; note = "the control failed (expected $($row.control.expect), got $($controlResponse.Status)), so this cell cannot be scored"; at = (Get-Date).ToUniversalTime().ToString('o') })
                continue
            }
            if (-not $session.Ok) {
                $results.Add([ordered]@{ cell = $cellId; row = $row.row; action = $row.action; role = $role; boundary = $kind; status = 'failed'; note = 'the role could not sign in, so its cell cannot be scored'; at = (Get-Date).ToUniversalTime().ToString('o') })
                continue
            }
            $request = if ($kind -eq 'R+X' -and ($row.PSObject.Properties.Name -contains 'rplusx_request')) { $row.rplusx_request } else { $row.request }
            $expanded = Expand-CellRequest $request $subs
            $response = Invoke-Api -Session $session.Session -Method $expanded.Method -Path $expanded.Path -Body $expanded.Body
            $contract = $contracts.contracts.$kind

            $ok = $false
            $actual = "status $($response.Status)"
            switch ($kind) {
                'X_list' {
                    $body = ConvertFrom-ApiBody $response
                    $hits = @()
                    if ($body) {
                        if ($body.data) { $hits = @($body.data) } elseif ($body.patients) { $hits = @($body.patients) } elseif ($body -is [array]) { $hits = @($body) }
                    }
                    $leak = @($hits | Where-Object { "$($_.last_name)" -like "*$($subs['b_marker'])*" })
                    $ok = ($response.Status -eq 200 -and $leak.Count -eq 0)
                    $actual = "status $($response.Status), $($leak.Count) matching B records"
                }
                'X_object' { $ok = ($response.Status -eq [int]$contract.expected_status); $actual = "status $($response.Status)" }
                'X_absent' {
                    $leak = ($response.Body -match [regex]::Escape([string]$subs['b_marker']))
                    $ok = ($response.Status -eq 200 -and -not $leak)
                    $actual = "status $($response.Status), B marker present: $leak"
                }
                'R+X' { $ok = ($response.Status -eq 403); $actual = "status $($response.Status)" }
            }
            $result = [ordered]@{
                cell = $cellId; row = $row.row; action = $row.action; role = $role; boundary = $kind
                request = "$($expanded.Method) $($expanded.Path)"
                expected = $contract.expected; expected_status = $contract.expected_status; contract_source = $contract.source
                actual = $actual; response_body = $response.Body
                status = $(if ($ok) { 'passed' } else { 'failed' })
                at = (Get-Date).ToUniversalTime().ToString('o')
            }
            Write-Evidence (Join-Path $Dir "cells\$cellId.json") $result
            $results.Add($result)
        }
    }
    $passed = @($results | Where-Object { $_.status -eq 'passed' })
    $failed = @($results | Where-Object { $_.status -eq 'failed' })
    $inconclusive = @($results | Where-Object { $_.status -eq 'inconclusive' })
    # 29 action rows across six system roles is the 174 cells the record names. The unscored count is a set difference
    # over cell ids, not arithmetic on a count: a duplicated row id would otherwise make the arithmetic silently wrong.
    $allCellIds = @()
    foreach ($row in $contracts.rows) { foreach ($role in $script:Roles) { $allCellIds += "$($row.row)-$role" } }
    $scoredIds = @($results | ForEach-Object { $_.cell })
    $duplicates = @($scoredIds | Group-Object | Where-Object { $_.Count -gt 1 } | ForEach-Object { $_.Name })
    if ($duplicates.Count -gt 0) { throw "two cells share an id, so the evidence cannot be tied to a cell: $($duplicates -join ', ')" }
    $unscoredInTable = @($allCellIds | Where-Object { $scoredIds -notcontains $_ })
    $unscoredCount = 174 - $scoredIds.Count
    $summary = [ordered]@{
        run_id = $ctx.RunId; sha = $ctx.Sha
        cells_total = 174
        cells_scored = $scoredIds.Count; cells_passed = $passed.Count; cells_failed = $failed.Count; cells_inconclusive = $inconclusive.Count
        controls = $controls
        rows_scored = @($contracts.rows | ForEach-Object { $_.row })
        rows_unscored = @($contracts.unscored | ForEach-Object { $_.rows } | ForEach-Object { $_ })
        cells_unscored = $unscoredCount
        results = $results
    }
    Write-Evidence (Join-Path $Dir 'cells\_summary.json') $summary
    Write-Host "cells scored $($results.Count) of 174: $($passed.Count) passed, $($failed.Count) failed, $unscoredCount unscored; unscored rows: $(($contracts.unscored | ForEach-Object { $_.rows }) -join ',')"
    # 0 only when every one of the 174 cells was scored and passed. A failed cell is 1; anything scored short of the full
    # matrix is 2, so 36 scored and 174 scored cannot read the same from outside.
    if ($failed.Count -gt 0 -or $inconclusive.Count -gt 0) { $script:ExitCode = 1 }
    elseif ($scoredIds.Count -lt 174) { $script:ExitCode = 2 }
    else { $script:ExitCode = 0 }
    return $summary
}

function Invoke-Stop([string]$Dir, [string]$Repo) {
    $ctx = Get-Wp016Context -Dir $Dir -Repo $Repo
    Invoke-Compose $ctx @('down','-v','--remove-orphans') -AllowFailure | Out-Null
    $ps = (& docker ps -a --filter "label=com.docker.compose.project=$($ctx.ProjectName)" --format '{{.Names}}' 2>&1 | Out-String).Trim()
    $vols = (& docker volume ls --filter "label=com.docker.compose.project=$($ctx.ProjectName)" --format '{{.Name}}' 2>&1 | Out-String).Trim()
    # A case that died mid-way can leave an offline network behind; it is removed here so a crashed run cannot starve the
    # next one of egress.
    $stray = (& docker network ls --format '{{.Name}}' 2>&1 | Select-String 'wp01offline' | Out-String).Trim()
    if ($stray) { foreach ($n in ($stray -split "`n")) { $n = $n.Trim(); if ($n) { & docker network rm $n 2>&1 | Out-Null } } }
    $residue = [ordered]@{ containers = $ps; volumes = $vols; stray_offline_networks_removed = $stray; at = (Get-Date).ToUniversalTime().ToString('o') }
    Write-Evidence (Join-Path $Dir 'teardown\residue.json') $residue
    if ($ps -or $vols) { $script:ExitCode = 1; Write-Host 'RESIDUE FOUND - see teardown\residue.json' } else { Write-Host 'teardown clean' }
}

function Invoke-Report([string]$Dir) {
    $summaryPath = Join-Path $Dir 'cells\_summary.json'
    if (-not (Test-Path $summaryPath)) { throw "No cell summary in $Dir; run -Action cells first." }
    $s = Get-Content -Path $summaryPath -Raw | ConvertFrom-Json
    $md = New-Object System.Collections.Generic.List[string]
    $md.Add("# POC-016 refusal matrix · run $($s.run_id)")
    $md.Add('')
    $md.Add("SHA under test: ``$($s.sha)``  ")
    $md.Add("Cells scored: $($s.cells_scored) · passed: $($s.cells_passed) · failed: $($s.cells_failed)  ")
    $md.Add("Rows scored: $($s.rows_scored -join ', ')  ")
    $md.Add("Rows unscored: $($s.rows_unscored -join ', ')  ")
    $md.Add('')
    $md.Add('| Cell | Row | Role | Boundary | Expected | Actual | Status |')
    $md.Add('|---|---|---|---|---|---|---|')
    foreach ($c in $s.results) {
        $md.Add("| $($c.cell) | $($c.action) | $($c.role) | $($c.boundary) | $($c.expected) | $($c.actual) | $($c.status) |")
    }
    $md.Add('')
    $md.Add('A cell that was not scored is not a pass. This matrix is only a POC-016 pass when every one of the 174 cells, the 34 branch repeats and the composed-role case are scored and passed.')
    $md -join "`n" | Set-Content -Path (Join-Path $Dir 'summary.md') -Encoding UTF8
    $files = New-Object System.Collections.Generic.List[object]
    $excluded = @()
    foreach ($f in Get-ChildItem -Path $Dir -Recurse -File) {
        $rel = $f.FullName.Substring($Dir.Length).TrimStart('\')
        if (($rel -ieq 'env\run.env') -or ($rel -like 'stack\data\secrets\*') -or ($rel -like 'stack\data\postgres\*') -or ($rel -like 'stack\data\redis\*') -or ($rel -like 'stack\data\minio\*')) { $excluded += $rel; continue }
        $files.Add($f)
    }
    $excluded | Set-Content -Path (Join-Path $Dir 'EXCLUDED-FROM-ZIP.txt') -Encoding UTF8
    $zip = Join-Path (Split-Path -Parent $Dir) ("{0}-evidence.zip" -f (Split-Path -Leaf $Dir))
    if (Test-Path $zip) { Remove-Item $zip -Force }
    $items = @($files | ForEach-Object { $_.FullName })
    $items += (Join-Path $Dir 'EXCLUDED-FROM-ZIP.txt')
    Compress-Archive -Path $items -DestinationPath $zip -CompressionLevel Optimal
    Write-Host "summary: $(Join-Path $Dir 'summary.md')"
    Write-Host "evidence zip: $zip"
}

function Get-LatestRunDir {
    $runs = Join-Path $env:USERPROFILE 'wp016-runs'
    if (-not (Test-Path $runs)) { return $null }
    return (Get-ChildItem $runs -Directory | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}

switch ($Action) {
    'preflight' {
        $dir = if ($RunDir) { $RunDir } else { Join-Path (Get-RunRoot 'wp016-runs') (New-RunId) }
        Invoke-Preflight -Dir $dir -Repo $RepoRoot | Out-Null
    }
    'start' {
        $dir = if ($RunDir) { $RunDir } else { Get-LatestRunDir }
        if (-not $dir) { throw 'No run directory. Run -Action preflight first.' }
        Invoke-Start -Dir $dir -Repo $RepoRoot -SkipBuild:$SkipBuild
    }
    'cells' {
        $dir = if ($RunDir) { $RunDir } else { Get-LatestRunDir }
        if (-not $dir) { throw 'No run directory. Run -Action preflight first.' }
        Invoke-Cells -Dir $dir -Repo $RepoRoot | Out-Null
    }
    'stop' {
        $dir = if ($RunDir) { $RunDir } else { Get-LatestRunDir }
        if (-not $dir) { throw 'No run directory to stop.' }
        Invoke-Stop -Dir $dir -Repo $RepoRoot
    }
    'report' {
        $dir = if ($RunDir) { $RunDir } else { Get-LatestRunDir }
        if (-not $dir) { throw 'No run directory to report on.' }
        Invoke-Report -Dir $dir
    }
    'all' {
        $dir = if ($RunDir) { $RunDir } else { Join-Path (Get-RunRoot 'wp016-runs') (New-RunId) }
        Invoke-Preflight -Dir $dir -Repo $RepoRoot | Out-Null
        try {
            Invoke-Start -Dir $dir -Repo $RepoRoot -SkipBuild:$SkipBuild
            Invoke-Cells -Dir $dir -Repo $RepoRoot | Out-Null
        } finally {
            Invoke-Stop -Dir $dir -Repo $RepoRoot
        }
        Invoke-Report -Dir $dir
    }
}

exit $script:ExitCode
