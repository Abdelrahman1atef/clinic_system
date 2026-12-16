# WP-01 runner · API helpers: TOTP, owner/staff sign-in, small fixtures.

function ConvertFrom-Base32([string]$Value) {
    $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
    $clean = ($Value.ToUpper() -replace '[^A-Z2-7]', '')
    $bits = ''
    foreach ($ch in $clean.ToCharArray()) { $bits += ([Convert]::ToString($alphabet.IndexOf($ch), 2)).PadLeft(5, '0') }
    $bytes = New-Object System.Collections.Generic.List[byte]
    for ($i = 0; $i + 8 -le $bits.Length; $i += 8) { $bytes.Add([Convert]::ToByte($bits.Substring($i, 8), 2)) }
    return $bytes.ToArray()
}

function Get-TotpCode([string]$Secret, [int]$Offset = 0) {
    $key = ConvertFrom-Base32 $Secret
    $counter = [int64]([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() / 30) + $Offset
    $buf = [System.BitConverter]::GetBytes($counter)
    [Array]::Reverse($buf)
    $hmac = New-Object System.Security.Cryptography.HMACSHA1 (,$key)
    $hash = $hmac.ComputeHash($buf)
    $o = $hash[$hash.Length - 1] -band 0x0f
    $bin = (($hash[$o] -band 0x7f) -shl 24) -bor ($hash[$o + 1] -shl 16) -bor ($hash[$o + 2] -shl 8) -bor $hash[$o + 3]
    return (($bin % 1000000).ToString('000000'))
}

$script:LastTotpStep = -1

function Get-FreshTotpCode([string]$Secret) {
    # The API refuses a code reused inside the same 30-second window (a real behaviour, not a harness quirk). So a code
    # is never handed out twice from the same step: the helper waits for the next window when one was just used.
    $step = [int64]([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() / 30)
    if ($step -le $script:LastTotpStep) {
        $wait = 31 - ([int]([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() % 30))
        Start-Sleep -Seconds $wait
        $step = [int64]([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() / 30)
    }
    $script:LastTotpStep = $step
    return (Get-TotpCode $Secret 0)
}

function Get-NextSlotToday([int]$MinutesAhead = 45) {
    # A booking made for a slot that has already passed fails for a clock reason, not for a clinic reason.
    $now = Get-Date
    $slot = $now.AddMinutes($MinutesAhead)
    $rounded = $slot.AddMinutes(15 - ($slot.Minute % 15)).AddSeconds(-$slot.Second)
    if ($rounded.Date -ne $now.Date -or $rounded.Hour -ge 22) { return $null }
    return $rounded.ToString('HH:mm')
}

function Get-CookieNames($Session) {
    $uri = [Uri]$Session.BaseUrl
    return @($Session.WebSession.Cookies.GetCookies($uri) | ForEach-Object { $_.Name })
}

function Connect-User($Ctx, [string]$Email, [string]$Password, [string]$SecretPath) {
    # Returns the session plus what happened, so a case can assert on it instead of guessing.
    $session = New-ApiSession $Ctx.BaseUrl
    $session.Name = $Email
    $trace = [ordered]@{ email = $Email; steps = @() }
    $login = Invoke-Api -Session $session -Method 'POST' -Path '/api/v1/auth/login' -Body @{ email = $Email; password = $Password }
    $trace.steps += [ordered]@{ step = 'login'; status = $login.Status; body = $login.Body }
    if ($login.Status -ne 200) { return [pscustomobject]@{ Session = $session; Ok = $false; Trace = $trace; Login = $login } }

    $body = ConvertFrom-ApiBody $login
    $challenge = $null
    if ($body -and $body.PSObject.Properties.Name -contains 'challenge_token') { $challenge = $body.challenge_token }
    $mode = $null
    if ($body -and $body.PSObject.Properties.Name -contains 'mfa') { $mode = $body.mfa }

    if ($challenge) {
        if ($mode -eq 'factor_setup') {
            $setup = Invoke-Api -Session $session -Method 'POST' -Path '/api/v1/auth/factor/setup' -Body @{ challenge_token = $challenge }
            $trace.steps += [ordered]@{ step = 'factor_setup'; status = $setup.Status; body = $setup.Body }
            $setupBody = ConvertFrom-ApiBody $setup
            if ($setup.Status -ne 200 -or -not $setupBody.secret) { return [pscustomobject]@{ Session = $session; Ok = $false; Trace = $trace; Login = $login } }
            $setupBody.secret | Set-Content -Path $SecretPath -Encoding ASCII -NoNewline
            $confirm = Invoke-Api -Session $session -Method 'POST' -Path '/api/v1/auth/factor/confirm' -Body @{ challenge_token = $challenge; code = (Get-FreshTotpCode $setupBody.secret) }
            $trace.steps += [ordered]@{ step = 'factor_confirm'; status = $confirm.Status; body = $confirm.Body }
            if ($confirm.Status -ne 200) { return [pscustomobject]@{ Session = $session; Ok = $false; Trace = $trace; Login = $login } }
        } else {
            if (-not (Test-Path $SecretPath)) { return [pscustomobject]@{ Session = $session; Ok = $false; Trace = $trace; Login = $login } }
            $secret = (Get-Content -Path $SecretPath -Raw).Trim()
            $verify = Invoke-Api -Session $session -Method 'POST' -Path '/api/v1/auth/factor/verify' -Body @{ challenge_token = $challenge; code = (Get-FreshTotpCode $secret) }
            $trace.steps += [ordered]@{ step = 'factor_verify'; status = $verify.Status; body = $verify.Body }
            if ($verify.Status -ne 200) { return [pscustomobject]@{ Session = $session; Ok = $false; Trace = $trace; Login = $login } }
        }
    }
    return [pscustomobject]@{ Session = $session; Ok = $true; Trace = $trace; Login = $login; Mode = $mode }
}

function Connect-Owner($Ctx) {
    return Connect-User -Ctx $Ctx -Email $Ctx.OwnerEmail -Password $Ctx.OwnerPassword -SecretPath (Join-Path $Ctx.DataDir 'secrets\owner-totp')
}

function Save-Artifact($Ctx, [string]$CaseId, [string]$Name, $Content) {
    $dir = Join-Path (Join-Path $Ctx.CasesDir $CaseId) 'artifacts'
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $path = Join-Path $dir $Name
    if ($Content -is [string]) { $Content | Set-Content -Path $path -Encoding UTF8 }
    else { $Content | ConvertTo-Json -Depth 12 | Set-Content -Path $path -Encoding UTF8 }
    return $path
}


# ---- fixtures and recovery helpers used by the restart cases ------------------------------------------------

function Wait-Ready($Ctx, [int]$TimeoutSeconds = 180) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $anon = New-ApiSession $Ctx.BaseUrl
    $last = $null
    while ($sw.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
        $last = Invoke-Api -Session $anon -Method 'GET' -Path '/health/ready' -TimeoutSec 10
        if ($last.Status -eq 200) { return [pscustomobject]@{ Ok = $true; Seconds = [int]$sw.Elapsed.TotalSeconds; Last = $last } }
        Start-Sleep -Seconds 3
    }
    return [pscustomobject]@{ Ok = $false; Seconds = [int]$sw.Elapsed.TotalSeconds; Last = $last }
}

function New-PaidInvoiceFixture($Ctx, [string]$CaseId, [int]$Amount = 300) {
    # A patient with an issued invoice and a cash payment against it: committed state a restart has to preserve.
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { throw 'the owner could not sign in, so the fixture cannot be built' }
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $surname = "Recovery$suffix"
    $pCreated = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'Synthetic'; last_name = $surname; date_of_birth = '1984-05-19'; gender = 'female' }
    $pBody = ConvertFrom-ApiBody $pCreated
    $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }
    $invoice = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/invoices' -Body @{ patient_id = $patientId; items = @(@{ description = 'Consultation'; quantity = 1; unit_price = $Amount }) }
    $invBody = ConvertFrom-ApiBody $invoice
    $invoiceId = if ($invBody.data) { $invBody.data.id } else { $invBody.id }
    $issued = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/invoices/$invoiceId/issue" -Body @{ }
    $payment = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/invoices/$invoiceId/payments" -Body @{ amount = $Amount; payment_method = 'cash' } -Headers @{ 'Idempotency-Key' = [guid]::NewGuid().ToString() }
    Save-Artifact $Ctx $CaseId 'fixture.json' @{
        patient_create = $pCreated.Status; patient_id = $patientId; surname = $surname
        invoice_create = $invoice.Status; invoice_id = $invoiceId; issue = $issued.Status
        payment = $payment.Status; amount = $Amount
    }
    return [pscustomobject]@{ Owner = $owner; PatientId = $patientId; Surname = $surname; InvoiceId = $invoiceId; Amount = $Amount; PaymentStatus = $payment.Status }
}

function Get-InvoiceState($Ctx, $Session, [string]$InvoiceId) {
    $read = Invoke-Api -Session $Session -Method 'GET' -Path "/api/v1/invoices/$InvoiceId"
    $body = ConvertFrom-ApiBody $read
    $inv = if ($body -and $body.data) { $body.data } else { $body }
    return [pscustomobject]@{ Status = $read.Status; Invoice = $inv; Raw = $read.Body }
}


function Get-OrCreateProvider($Ctx) {
    # A visit can only be started by the appointment's assigned provider, so a case that needs a clinical write needs a
    # provider of its own rather than the owner. Created once per run and reused.
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { throw 'the owner could not sign in, so no provider can be created' }
    $pwPath = Join-Path $Ctx.DataDir 'secrets\provider-password'
    if (-not (Test-Path $pwPath)) {
        $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
        $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
        if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
        $roles = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/roles'
        $roleList = @((ConvertFrom-ApiBody $roles).data)
        if ($roleList.Count -eq 0) { $roleList = @((ConvertFrom-ApiBody $roles).roles) }
        $doctorRole = $roleList | Where-Object { $_.slug -eq 'doctor' } | Select-Object -First 1
        if (-not $doctorRole) { throw 'organisation has no doctor role, so a provider cannot be created' }
        $pw = 'Pr00f-Provider-' + (New-Secret 8)
        $res = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/users' -Body @{
            branch_id = $branch.id; role_ids = @($doctorRole.id); email = 'doctor@proof.local'; password = $pw
            first_name = 'Synthetic'; last_name = 'Provider'; is_provider = $true
        }
        if ($res.Status -ne 201) { throw "the provider member could not be created (status $($res.Status)): $($res.Body)" }
        $pw | Set-Content -Path $pwPath -Encoding ASCII -NoNewline
        $branch.id | Set-Content -Path (Join-Path $Ctx.DataDir 'secrets\branch-id') -Encoding ASCII -NoNewline
    }
    $password = (Get-Content -Path $pwPath -Raw).Trim()
    $session = Connect-User -Ctx $Ctx -Email 'doctor@proof.local' -Password $password -SecretPath (Join-Path $Ctx.DataDir 'secrets\provider-totp')
    if (-not $session.Ok) { throw 'the provider could not sign in' }
    $providers = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/providers'
    $body = ConvertFrom-ApiBody $providers
    $list = @()
    if ($body) { if ($body.data) { $list = @($body.data) } elseif ($body.providers) { $list = @($body.providers) } }
    $mine = @($list | Where-Object { "$($_.email)" -eq 'doctor@proof.local' -or "$($_.user.email)" -eq 'doctor@proof.local' })
    if ($mine.Count -eq 0) { $mine = @($list) }
    return [pscustomobject]@{ Session = $session.Session; ProviderId = $(if ($mine.Count -gt 0) { $mine[-1].id } else { $null }); Count = $list.Count }
}
