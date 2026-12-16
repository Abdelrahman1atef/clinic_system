# POC-002 · Owner authentication, and the second factor really gates the session
function Invoke-Wp01Case {
    param($Ctx)
    $anon = New-ApiSession $Ctx.BaseUrl
    $wrong = Invoke-Api -Session $anon -Method 'POST' -Path '/api/v1/auth/login' -Body @{ email = $Ctx.OwnerEmail; password = 'definitely-not-the-password' }
    Save-Artifact $Ctx 'POC-002' 'wrong-password.json' @{ status = $wrong.Status; body = $wrong.Body }

    $connected = Connect-Owner $Ctx
    Save-Artifact $Ctx 'POC-002' 'sign-in-trace.json' $connected.Trace
    if (-not $connected.Ok) {
        return New-CaseResult -Id 'POC-002' -Status 'fail' -Assertions @(
            (New-Assertion 'wrong password is refused' ($wrong.Status -ge 400 -and $wrong.Status -lt 500) '4xx' $wrong.Status),
            (New-Assertion 'owner sign-in completes' $false 'a session' ("see artifacts\sign-in-trace.json, last step status " + $connected.Trace.steps[-1].status))
        )
    }

    $session = $connected.Session
    $factor = Invoke-Api -Session $session -Method 'GET' -Path '/api/v1/users/me/factor'
    Save-Artifact $Ctx 'POC-002' 'factor.json' @{ status = $factor.Status; body = $factor.Body }
    $factorBody = ConvertFrom-ApiBody $factor

    $status = Invoke-Api -Session $session -Method 'GET' -Path '/api/v1/auth/status'
    Save-Artifact $Ctx 'POC-002' 'status.json' @{ status = $status.Status; body = $status.Body }

    $cookies = @($session.WebSession.Cookies.GetCookies([Uri]$Ctx.BaseUrl))
    $refresh = $cookies | Where-Object { $_.Name -eq 'clinic_rt' } | Select-Object -First 1
    $cookieFacts = @($cookies | ForEach-Object { @{ name = $_.Name; http_only = $_.HttpOnly; secure = $_.Secure; path = $_.Path } })

    # A second sign-in must ask for the code, not hand out a session.
    $second = New-ApiSession $Ctx.BaseUrl
    $secondLogin = Invoke-Api -Session $second -Method 'POST' -Path '/api/v1/auth/login' -Body @{ email = $Ctx.OwnerEmail; password = $Ctx.OwnerPassword }
    $secondBody = ConvertFrom-ApiBody $secondLogin
    $secondChallenge = $null
    if ($secondBody -and $secondBody.PSObject.Properties.Name -contains 'challenge_token') { $secondChallenge = $secondBody.challenge_token }
    $secondStatus = Invoke-Api -Session $second -Method 'GET' -Path '/api/v1/auth/status'
    Save-Artifact $Ctx 'POC-002' 'second-sign-in.json' @{ login_status = $secondLogin.Status; login_body = $secondLogin.Body; status_before_code = $secondStatus.Status }
    $verify = $null
    if ($secondChallenge) {
        $secret = (Get-Content -Path (Join-Path $Ctx.DataDir 'secrets\owner-totp') -Raw).Trim()
        $verify = Invoke-Api -Session $second -Method 'POST' -Path '/api/v1/auth/factor/verify' -Body @{ challenge_token = $secondChallenge; code = (Get-FreshTotpCode $secret) }
        $afterVerify = Invoke-Api -Session $second -Method 'GET' -Path '/api/v1/auth/status'
        Save-Artifact $Ctx 'POC-002' 'second-verify.json' @{ verify_status = $verify.Status; verify_body = $verify.Body; status_after_code = $afterVerify.Status }
    }

    $assertions = @(
        (New-Assertion 'wrong password is refused' ($wrong.Status -ge 400 -and $wrong.Status -lt 500) '4xx' $wrong.Status),
        (New-Assertion 'owner sign-in completes with the authenticator code' $connected.Ok 'a session' 'session established'),
        (New-Assertion 'the factor is enrolled for the owner' ($factorBody.enrolled -eq $true) $true $factorBody.enrolled),
        (New-Assertion 'the refresh cookie is httpOnly' ($null -ne $refresh -and $refresh.HttpOnly -eq $true) 'clinic_rt httpOnly' ($cookieFacts | ConvertTo-Json -Compress)),
        (New-Assertion 'a second sign-in without the code gets no session' ($secondStatus.Status -ne 200) 'not 200' $secondStatus.Status),
        (New-Assertion 'the code completes the second sign-in' ($secondChallenge -ne $null -and $verify -and $verify.Status -eq 200) 200 $(if ($verify) { $verify.Status } else { 'no challenge was issued' }))
    )
    return New-CaseResult -Id 'POC-002' -Status 'pass' -Assertions $assertions -Facts @{ cookies = $cookieFacts }
}
