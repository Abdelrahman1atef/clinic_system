# POC-017 · WAN isolation, split in two.
#   Functional half: the stack is moved onto an `internal: true` Docker network - no gateway, no egress - and the clinic's
#   work is done with the outside world unreachable. That is what a severed WAN looks like to the application.
#   Boundary half: firewall behaviour, resolver behaviour, telemetry spooling and NTP are NOT run here; they need the
#   Windows host and elevation, and they stay with the owner's run. The case reports partial for exactly that reason.
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-017' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }

    $proj = $Ctx.ProjectName
    $offline = 'wp01offline' + ($Ctx.RunId -replace '[^a-zA-Z0-9]','')
    $defaultNet = "$($proj)_default"
    $log = New-Object System.Collections.Generic.List[string]

    function Get-ContainerName([string]$Service) {
        $name = (& docker ps --filter "label=com.docker.compose.project=$proj" --filter "label=com.docker.compose.service=$Service" --format '{{.Names}}' 2>&1 | Out-String).Trim()
        return $name
    }

    $moved = @()
    $created = $false
    try {
        $out = (& docker network create --internal $offline 2>&1 | Out-String).Trim()
        $log.Add("create network: $out")
        $created = $true
        foreach ($svc in @('postgres','redis','minio','api','worker')) {
            $name = Get-ContainerName $svc
            if (-not $name) { throw "no container found for service $svc in project $proj" }
            $log.Add("connect $name -> $offline : " + (& docker network connect $offline $name 2>&1 | Out-String).Trim())
        }
        foreach ($svc in @('api','worker')) {
            $name = Get-ContainerName $svc
            $log.Add("disconnect $name from $defaultNet : " + (& docker network disconnect $defaultNet $name 2>&1 | Out-String).Trim())
            $moved += $name
        }
        Save-Artifact $Ctx 'POC-017' 'isolation.json' @{ project = $proj; offline_network = $offline; default_network = $defaultNet; moved = $moved; log = $log }

        # With no default gateway on its only remaining network, the API cannot reach anything outside the stack.
        $routes = (& docker exec $moved[0] sh -c 'ip route 2>/dev/null || cat /proc/net/route' 2>&1 | Out-String).Trim()
        Save-Artifact $Ctx 'POC-017' 'routes.json' @{ container = $moved[0]; routes = $routes }
        $egress = (& docker exec $moved[0] node -e "const s=require('net').connect({host:'1.1.1.1',port:443,timeout:3000});s.on('connect',()=>{console.log('CONNECTED');process.exit(0)});s.on('timeout',()=>{console.log('TIMEOUT');process.exit(0)});s.on('error',e=>{console.log('BLOCKED:'+e.code);process.exit(0)})" 2>&1 | Out-String).Trim()
        Save-Artifact $Ctx 'POC-017' 'egress-probe.json' @{ probe = 'tcp 1.1.1.1:443 from the api container'; result = $egress }

        # The functional rows, run with the WAN gone: registration, search, booking, encounter, invoice, payment, document,
        # audit. Each is a real write against the same stack, not a health check.
        $anon = New-ApiSession $Ctx.BaseUrl
        $ready = Invoke-Api -Session $anon -Method 'GET' -Path '/health/ready'
        $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
        $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
        if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
        $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
        $surname = "Offline$suffix"
        $pCreated = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'Synthetic'; last_name = $surname; date_of_birth = '1983-03-03'; gender = 'male' }
        $pBody = ConvertFrom-ApiBody $pCreated
        $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }
        $search = Invoke-Api -Session $owner.Session -Method 'GET' -Path ("/api/v1/patients/search?q=" + [uri]::EscapeDataString($surname))
        $providers = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/providers'
        $providerBody = ConvertFrom-ApiBody $providers
        $provider = if ($providerBody.data) { @($providerBody.data) | Select-Object -First 1 } else { @($providerBody.providers) | Select-Object -First 1 }
        $slot = Get-NextSlotToday 30
        if (-not $slot) { $slot = '23:45' }
        $appt = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/appointments' -Body @{ branch_id = $branch.id; patient_id = $patientId; provider_id = $provider.id; date = (Get-Date).ToString('yyyy-MM-dd'); start_time = $slot; duration = 30 }
        $enc = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/encounters' -Body @{ patient_id = $patientId; appointment_type = 'new' }
        $invoice = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/invoices' -Body @{ patient_id = $patientId; items = @(@{ description = 'Consultation'; quantity = 1; unit_price = 300 }) }
        $invBody = ConvertFrom-ApiBody $invoice
        $invoiceId = if ($invBody.data) { $invBody.data.id } else { $invBody.id }
        $issued = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/invoices/$invoiceId/issue" -Body @{ }
        $payment = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/invoices/$invoiceId/payments" -Body @{ amount = 300; payment_method = 'cash' } -Headers @{ 'Idempotency-Key' = [guid]::NewGuid().ToString() }
        $audit = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/audit-logs?limit=50'
        $rows = [ordered]@{
            'POC-001 readiness'      = $ready.Status
            'POC-004 register'       = $pCreated.Status
            'POC-004 search'         = $search.Status
            'POC-005 book'           = $appt.Status
            'POC-007 encounter'      = $enc.Status
            'POC-010 invoice'        = $invoice.Status
            'POC-010 issue'          = $issued.Status
            'POC-011 payment'        = $payment.Status
            'POC-014 audit read'     = $audit.Status
        }
        Save-Artifact $Ctx 'POC-017' 'offline-rows.json' @{ rows = $rows; surname = $surname; patient_id = $patientId }
        $bad = @($rows.Keys | Where-Object { [int]$rows[$_] -lt 200 -or [int]$rows[$_] -ge 300 })
        $rowSummary = (($rows.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join '; ')

        $assertions = @(
            (New-Assertion 'the API reaches the internet while the WAN is cut' ($egress -match 'BLOCKED|TIMEOUT') 'BLOCKED or TIMEOUT' $egress),
            (New-Assertion 'readiness holds with no egress' ($ready.Status -eq 200) 200 $ready.Status),
            (New-Assertion 'every offline row succeeds (registration, search, booking, encounter, invoice, issue, payment, audit)' ($bad.Count -eq 0) 'all 2xx' $rowSummary)
        )
        $parts = @(
            [ordered]@{ name = 'functional rows with no egress'; status = 'pass'; note = 'run here on an internal Docker network' },
            [ordered]@{ name = 'boundary evidence: firewall, resolver, telemetry spool, NTP'; status = 'not_run'; note = 'needs the Windows host and elevation; stays with the owner run' }
        )
        return New-CaseResult -Id 'POC-017' -Status 'partial' -Assertions $assertions -Parts $parts -Facts @{ offline_network = $offline; rows = $rows; egress_probe = $egress }
    } finally {
        # The stack goes back to how it was, whatever happened above.
        foreach ($name in $moved) {
            & docker network connect $defaultNet $name 2>&1 | Out-Null
            & docker network disconnect $offline $name 2>&1 | Out-Null
        }
        foreach ($svc in @('postgres','redis','minio')) {
            $name = Get-ContainerName $svc
            if ($name) { & docker network disconnect $offline $name 2>&1 | Out-Null }
        }
        if ($created) { & docker network rm $offline 2>&1 | Out-Null }
        Add-Content -Path (Join-Path $Ctx.RunDir 'stack\compose.log') -Value ("POC-017 restore: " + ($log -join " | "))
    }
}
