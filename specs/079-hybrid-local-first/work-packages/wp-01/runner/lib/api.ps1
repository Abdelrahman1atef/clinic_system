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
            $confirm = Invoke-Api -Session $session -Method 'POST' -Path '/api/v1/auth/factor/confirm' -Body @{ challenge_token = $challenge; code = (Get-TotpCode $setupBody.secret 0) }
            $trace.steps += [ordered]@{ step = 'factor_confirm'; status = $confirm.Status; body = $confirm.Body }
            if ($confirm.Status -ne 200) { return [pscustomobject]@{ Session = $session; Ok = $false; Trace = $trace; Login = $login } }
        } else {
            if (-not (Test-Path $SecretPath)) { return [pscustomobject]@{ Session = $session; Ok = $false; Trace = $trace; Login = $login } }
            $secret = (Get-Content -Path $SecretPath -Raw).Trim()
            $verify = Invoke-Api -Session $session -Method 'POST' -Path '/api/v1/auth/factor/verify' -Body @{ challenge_token = $challenge; code = (Get-TotpCode $secret 0) }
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
