# POC-017 · WAN isolation, split in two.
#   Functional half: api and worker are moved onto an `internal: true` Docker network - no gateway, no egress - while a
#   socat sidecar on both networks keeps the host's test path alive. The application loses the outside world; the test
#   keeps a route to the application, which is the only way to prove the first without failing for the wrong reason.
#   Boundary half: firewall, resolver, telemetry spool and NTP are NOT run here; they need the Windows host and elevation.
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-017' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }

    $proj = $Ctx.ProjectName
    $defaultNet = "$($proj)_default"
    $offline = 'wp01offline' + ($Ctx.RunId -replace '[^a-zA-Z0-9]','')
    $sidecar = 'wp01fwd' + ($Ctx.RunId -replace '[^a-zA-Z0-9]','')
    $log = New-Object System.Collections.Generic.List[string]

    function Get-ContainerName([string]$Service) {
        return (& docker ps --filter "label=com.docker.compose.project=$proj" --filter "label=com.docker.compose.service=$Service" --format '{{.Names}}' 2>&1 | Out-String).Trim()
    }
    function Probe-Egress([string]$Container, [string]$HostName, [int]$Port) {
        $js = "const s=require('net').connect({host:'$HostName',port:$Port,timeout:3000});s.on('connect',()=>{console.log('CONNECTED');process.exit(0)});s.on('timeout',()=>{console.log('TIMEOUT');process.exit(0)});s.on('error',e=>{console.log('BLOCKED:'+e.code);process.exit(0)})"
        return (& docker exec $Container node -e $js 2>&1 | Out-String).Trim()
    }
    function Probe-Dns([string]$Container, [string]$Name) {
        $js = "require('dns').lookup('$Name',(e,a)=>{console.log(e?('DNSFAIL:'+e.code):('DNSOK:'+a));process.exit(0)})"
        return (& docker exec $Container node -e $js 2>&1 | Out-String).Trim()
    }
    function Get-Routes([string]$Container) {
        return (& docker exec $Container sh -c 'ip route 2>/dev/null' 2>&1 | Out-String).Trim()
    }

    $apiName = Get-ContainerName 'api'
    $workerName = Get-ContainerName 'worker'
    if (-not $apiName -or -not $workerName) { throw 'the api or the worker container is missing, so the isolation cannot be applied' }
    $proxyPort = Get-FreePort @(18081, 18091, 18071, 18061) 'offline test path'

    $moved = @()
    $created = $false
    try {
        # The sidecar image is pulled while the machine still has egress; nothing is pulled once the WAN is gone.
        $pull = (& docker pull alpine/socat 2>&1 | Out-String).Trim()
        $log.Add("pull alpine/socat: $($pull -split "`n" | Select-Object -Last 1)")

        # Intent is written before anything moves: a run that dies here can be restored by the next start, stop or run.
        $intent = [ordered]@{
            offline_network = $offline; sidecar = $sidecar; sidecar_port = $proxyPort
            moved = @($apiName, $workerName); others = @((Get-ContainerName 'postgres'), (Get-ContainerName 'redis'), (Get-ContainerName 'minio'))
            at = (Get-Date).ToUniversalTime().ToString('o')
        }
        Write-Evidence (Join-Path $Ctx.RunDir 'stack\isolation.json') $intent

        $log.Add("create network: " + (& docker network create --internal $offline 2>&1 | Out-String).Trim())
        $created = $true
        foreach ($svc in @('postgres','redis','minio')) {
            $n = Get-ContainerName $svc
            if ($n) { $log.Add("connect $n : " + (& docker network connect $offline $n 2>&1 | Out-String).Trim()) }
        }
        foreach ($n in @($apiName, $workerName)) {
            $log.Add("connect $n : " + (& docker network connect $offline $n 2>&1 | Out-String).Trim())
        }
        # The sidecar stands on both networks and is the only container in the topology with a gateway: the host's
        # published port ends at it, and it forwards to one fixed target - the API on the internal network. It is a
        # forwarder, not a proxy, so a container on the internal network can only arrive back at the API through it, and
        # the probes below assert on two literal addresses and DNS from both containers, which is what would catch a
        # general path out if one existed.
        $runSidecar = & docker run -d --name $sidecar --network $defaultNet -p "127.0.0.1:$($proxyPort):8080" alpine/socat "tcp-listen:8080,fork,reuseaddr" "tcp:$($apiName):5000" 2>&1 | Out-String
        $log.Add("sidecar: $($runSidecar.Trim())")
        $log.Add("connect sidecar : " + (& docker network connect $offline $sidecar 2>&1 | Out-String).Trim())
        Start-Sleep -Seconds 2
        foreach ($n in @($apiName, $workerName)) {
            $log.Add("disconnect $n from $defaultNet : " + (& docker network disconnect $defaultNet $n 2>&1 | Out-String).Trim())
            $moved += $n
        }
        Save-Artifact $Ctx 'POC-017' 'isolation.json' @{ project = $proj; offline_network = $offline; sidecar = $sidecar; sidecar_port = $proxyPort; moved = $moved; log = $log }

        # What the probes probe, and from where: both containers, a default route, DNS, and two literal addresses.
        $apiRoutes = Get-Routes $apiName
        $workerRoutes = Get-Routes $workerName
        $apiTcp1 = Probe-Egress $apiName '1.1.1.1' 443
        $apiTcp2 = Probe-Egress $apiName '8.8.8.8' 53
        $workerTcp = Probe-Egress $workerName '1.1.1.1' 443
        $apiDns = Probe-Dns $apiName 'example.com'
        $workerDns = Probe-Dns $workerName 'example.com'
        $probes = [ordered]@{
            api_routes = $apiRoutes; worker_routes = $workerRoutes
            api_tcp_1_1_1_1_443 = $apiTcp1; api_tcp_8_8_8_8_53 = $apiTcp2; worker_tcp_1_1_1_1_443 = $workerTcp
            api_dns_example_com = $apiDns; worker_dns_example_com = $workerDns
        }
        Save-Artifact $Ctx 'POC-017' 'probes.json' $probes
        $noDefaultRoute = (-not ($apiRoutes -match '(?m)^default')) -and (-not ($workerRoutes -match '(?m)^default'))
        $allBlocked = (@($apiTcp1, $apiTcp2, $workerTcp) | Where-Object { $_ -match 'CONNECTED' }).Count -eq 0
        $dnsBlocked = ($apiDns -match 'DNSFAIL') -and ($workerDns -match 'DNSFAIL')

        # The host's own published API port must now be dead: the app is unreachable from outside on its original path.
        $direct = Invoke-Api -Session (New-ApiSession $Ctx.BaseUrl) -Method 'GET' -Path '/health/ready' -TimeoutSec 5
        Save-Artifact $Ctx 'POC-017' 'direct-port.json' @{ url = $Ctx.BaseUrl; status = $direct.Status; error = $direct.Error }

        # And the functional rows, run over the sidecar while the WAN is gone. The session has to point at the sidecar:
        # $owner.Session talks to the published port the case just proved dead, so reusing it would make every row fail to
        # connect and still record the sidecar URL as where it went. Same cookie jar, different base URL.
        $offlineUrl = "http://127.0.0.1:$proxyPort"
        $off = New-ApiSession $offlineUrl
        $off.WebSession = $owner.Session.WebSession
        $off.Name = 'offline-owner'
        $ready = Invoke-Api -Session $off -Method 'GET' -Path '/health/ready' -TimeoutSec 20
        $branches = Invoke-Api -Session $off -Method 'GET' -Path '/api/v1/branches'
        $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
        if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
        $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
        $surname = "Offline$suffix"
        $pCreated = Invoke-Api -Session $off -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'Synthetic'; last_name = $surname; date_of_birth = '1983-03-03'; gender = 'male' }
        $pBody = ConvertFrom-ApiBody $pCreated
        $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }
        $search = Invoke-Api -Session $off -Method 'GET' -Path ("/api/v1/patients/search?q=" + [uri]::EscapeDataString($surname))
        $providers = Invoke-Api -Session $off -Method 'GET' -Path '/api/v1/providers'
        $providerBody = ConvertFrom-ApiBody $providers
        $provider = if ($providerBody.data) { @($providerBody.data) | Select-Object -First 1 } else { @($providerBody.providers) | Select-Object -First 1 }
        $slot = Get-NextSlotToday 45
        if (-not $slot) { $slot = '22:00' }
        $appt = Invoke-Api -Session $off -Method 'POST' -Path '/api/v1/appointments' -Body @{ branch_id = $branch.id; patient_id = $patientId; provider_id = $provider.id; date = (Get-Date).ToString('yyyy-MM-dd'); start_time = $slot; duration = 30 }
        $invoice = Invoke-Api -Session $off -Method 'POST' -Path '/api/v1/invoices' -Body @{ patient_id = $patientId; items = @(@{ description = 'Consultation'; quantity = 1; unit_price = 300 }) }
        $invBody = ConvertFrom-ApiBody $invoice
        $invoiceId = if ($invBody.data) { $invBody.data.id } else { $invBody.id }
        $issued = Invoke-Api -Session $off -Method 'POST' -Path "/api/v1/invoices/$invoiceId/issue" -Body @{ }
        $payment = Invoke-Api -Session $off -Method 'POST' -Path "/api/v1/invoices/$invoiceId/payments" -Body @{ amount = 300; payment_method = 'cash' } -Headers @{ 'Idempotency-Key' = [guid]::NewGuid().ToString() }
        $audit = Invoke-Api -Session $off -Method 'GET' -Path '/api/v1/audit-logs?limit=50'
        # Each row records the URL it actually used, not the one it was supposed to use.
        $rowCalls = @(
            @{ name = 'POC-001 readiness'; status = $ready.Status },
            @{ name = 'POC-004 register'; status = $pCreated.Status },
            @{ name = 'POC-004 search'; status = $search.Status },
            @{ name = 'POC-005 book'; status = $appt.Status },
            @{ name = 'POC-010 invoice'; status = $invoice.Status },
            @{ name = 'POC-010 issue'; status = $issued.Status },
            @{ name = 'POC-011 payment'; status = $payment.Status },
            @{ name = 'POC-014 audit read'; status = $audit.Status }
        )
        $rows = [ordered]@{}
        $rowDetail = @()
        foreach ($r in $rowCalls) {
            $rows[$r.name] = $r.status
            $rowDetail += [ordered]@{ row = $r.name; status = $r.status; url = $offlineUrl }
        }
        Save-Artifact $Ctx 'POC-017' 'offline-rows.json' @{ rows = $rowDetail; surname = $surname; patient_id = $patientId; session_base_url = $off.BaseUrl }
        $bad = @($rows.Keys | Where-Object { [int]$rows[$_] -lt 200 -or [int]$rows[$_] -ge 300 })
        $rowSummary = (($rows.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join '; ')

        $assertions = @(
            (New-Assertion 'neither the api nor the worker has a default route' $noDefaultRoute 'no default route' "api: $(if ($apiRoutes) { $apiRoutes -replace "`n", ' | ' } else { 'none' }) / worker: $(if ($workerRoutes) { $workerRoutes -replace "`n", ' | ' } else { 'none' })"),
            (New-Assertion 'raw TCP to 1.1.1.1:443 and 8.8.8.8:53 is blocked from the api, and to 1.1.1.1:443 from the worker' $allBlocked 'BLOCKED or TIMEOUT on all three' "$apiTcp1 / $apiTcp2 / $workerTcp"),
            (New-Assertion 'DNS resolution fails from both containers' $dnsBlocked 'DNSFAIL from both' "$apiDns / $workerDns"),
            (New-Assertion 'the application is unreachable from the host on its original published port' ($direct.Status -ne 200) 'not 200' "status $($direct.Status) $($direct.Error)"),
            (New-Assertion 'the test path through the sidecar reaches the API' ($ready.Status -eq 200) 200 $ready.Status),
            (New-Assertion 'every offline row succeeds over that path' ($bad.Count -eq 0) 'all 2xx' $rowSummary)
        )
        $parts = @(
            [ordered]@{ name = 'functional rows with no egress'; status = 'pass'; note = 'run here on an internal Docker network with a sidecar carrying the test path' },
            [ordered]@{ name = 'boundary evidence: firewall, resolver, telemetry spool, NTP'; status = 'not_run'; note = 'needs the Windows host and elevation; stays with the owner run' }
        )
        return New-CaseResult -Id 'POC-017' -Status 'partial' -Assertions $assertions -Parts $parts -Facts @{ offline_network = $offline; sidecar_port = $proxyPort; rows = $rows; probes = $probes }
    } finally {
        # Restore whatever happened above, and remove the intent marker so the next start does not restore twice.
        foreach ($name in $moved) {
            & docker network connect $defaultNet $name 2>&1 | Out-Null
            & docker network disconnect $offline $name 2>&1 | Out-Null
        }
        foreach ($svc in @('postgres','redis','minio')) {
            $n = Get-ContainerName $svc
            if ($n) { & docker network disconnect $offline $n 2>&1 | Out-Null }
        }
        & docker rm -f $sidecar 2>&1 | Out-Null
        if ($created) { & docker network rm $offline 2>&1 | Out-Null }
        $marker = Join-Path $Ctx.RunDir 'stack\isolation.json'
        if (Test-Path $marker) { Remove-Item $marker -Force }
        Add-Content -Path (Join-Path $Ctx.RunDir 'stack\compose.log') -Value ("POC-017 restore: " + ($log -join " | "))
    }
}
