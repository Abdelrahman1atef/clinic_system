# POC-002 · Owner authentication: the password alone opens the session (#694)
#
# What this case used to prove: that a password alone issues no token and asks for an authenticator step, and that a code
# completes the sign-in. The second factor is off on every profile by the owner's decision of 24 December (#694, console half
# #702), so this asserts what replaced that: the password alone opens the session, the payload says no factor is asked for, and
# the factor routes that remain cannot issue a token on their own. The second factor was also doing two jobs its name did not
# mention - clearing the failure counter and moving last_login_at - and neither is driven here, because locking the owner would
# lock the rest of the run out; the unit cases hold both.
function Invoke-Wp01Case {
    param($Ctx)
    $anon = New-ApiSession $Ctx.BaseUrl
    $wrong = Invoke-Api -Session $anon -Method 'POST' -Path '/api/v1/auth/login' -Body @{ email = $Ctx.OwnerEmail; password = 'definitely-not-the-password' }
    Save-Artifact $Ctx 'POC-002' 'wrong-password.json' @{ status = $wrong.Status; body = $wrong.Body }

    $connected = Connect-Owner $Ctx
    Save-Artifact $Ctx 'POC-002' 'sign-in-trace.json' $connected.Trace
    if (-not $connected.Ok) {
        return New-CaseResult -Id 'POC-002' -Status 'fail' -Assertions @(
            (New-Assertion 'a wrong password is refused' ($wrong.Status -ge 400 -and $wrong.Status -lt 500) '4xx' $wrong.Status),
            (New-Assertion 'the owner signs in with the password alone' $false 'a session' ("see artifacts\sign-in-trace.json, last step status " + $connected.Trace.steps[-1].status))
        )
    }

    $session = $connected.Session
    $loginBody = ConvertFrom-ApiBody $connected.Login
    $token = $null
    $mfa = $null
    if ($loginBody) {
        if ($loginBody.PSObject.Properties.Name -contains 'token') { $token = $loginBody.token }
        if (($loginBody.PSObject.Properties.Name -contains 'user') -and $loginBody.user -and ($loginBody.user.PSObject.Properties.Name -contains 'capabilities')) {
            $mfa = $loginBody.user.capabilities.mfa
        }
    }
    Save-Artifact $Ctx 'POC-002' 'sign-in-payload.json' @{ status = $connected.Login.Status; token_issued = ($null -ne $token); capabilities_mfa = $mfa }

    # #694 deleted nothing, so the factor's own routes are still mounted: the one that used to open a session must not be able to
    # mint a token without the challenge nothing hands out any more, and the stored factor must still be readable.
    $factor = Invoke-Api -Session $session -Method 'GET' -Path '/api/v1/users/me/factor'
    Save-Artifact $Ctx 'POC-002' 'factor.json' @{ status = $factor.Status; body = $factor.Body }
    $factorBody = ConvertFrom-ApiBody $factor
    $noChallenge = Invoke-Api -Session (New-ApiSession $Ctx.BaseUrl) -Method 'POST' -Path '/api/v1/auth/factor/verify' -Body @{ code = '000000' }
    Save-Artifact $Ctx 'POC-002' 'factor-without-challenge.json' @{ status = $noChallenge.Status; body = $noChallenge.Body }
    # Pinned to the exact refusal, not a range: with no challenge token the route is stopped by validation before it reaches
    # any factor logic, and the run shows that as 400 naming challenge_token (dispatch 51745151980).
    $noChallengeFields = @((ConvertFrom-ApiBody $noChallenge).error | Where-Object { $null -ne $_.field } | ForEach-Object { $_.field })

    $status = Invoke-Api -Session $session -Method 'GET' -Path '/api/v1/auth/status'
    Save-Artifact $Ctx 'POC-002' 'status.json' @{ status = $status.Status; body = $status.Body }

    $cookies = @($session.WebSession.Cookies.GetCookies([Uri]$Ctx.BaseUrl))
    $refresh = $cookies | Where-Object { $_.Name -eq 'clinic_rt' } | Select-Object -First 1
    $cookieFacts = @($cookies | ForEach-Object { @{ name = $_.Name; http_only = $_.HttpOnly; secure = $_.Secure; path = $_.Path } })

    # A second sign-in must open a session by itself, not hand out a challenge.
    $second = New-ApiSession $Ctx.BaseUrl
    $secondLogin = Invoke-Api -Session $second -Method 'POST' -Path '/api/v1/auth/login' -Body @{ email = $Ctx.OwnerEmail; password = $Ctx.OwnerPassword }
    $secondBody = ConvertFrom-ApiBody $secondLogin
    $secondToken = $null
    $secondChallenge = $null
    if ($secondBody) {
        if ($secondBody.PSObject.Properties.Name -contains 'token') { $secondToken = $secondBody.token }
        if ($secondBody.PSObject.Properties.Name -contains 'challenge_token') { $secondChallenge = $secondBody.challenge_token }
    }
    $secondStatus = Invoke-Api -Session $second -Method 'GET' -Path '/api/v1/auth/status'
    Save-Artifact $Ctx 'POC-002' 'second-sign-in.json' @{ login_status = $secondLogin.Status; login_body = $secondLogin.Body; status_after_login = $secondStatus.Status }

    $assertions = @(
        (New-Assertion 'a wrong password is refused' ($wrong.Status -ge 400 -and $wrong.Status -lt 500) '4xx' $wrong.Status),
        (New-Assertion 'a wrong password issues no token' ($null -eq (ConvertFrom-ApiBody $wrong).token) $false ($null -ne (ConvertFrom-ApiBody $wrong).token)),
        (New-Assertion 'the owner signs in with the password alone' ($connected.Ok -and $null -ne $token) 'a session and a token' ('session=' + $connected.Ok + ' token=' + ($null -ne $token))),
        (New-Assertion 'the payload says the second factor is off for this installation' ($mfa -eq $false) $false $mfa),
        (New-Assertion 'the refresh cookie is httpOnly' ($null -ne $refresh -and $refresh.HttpOnly -eq $true) 'clinic_rt httpOnly' ($cookieFacts | ConvertTo-Json -Compress)),
        (New-Assertion 'a second sign-in asks for no challenge and gets a session' ($secondLogin.Status -eq 200 -and $null -eq $secondChallenge -and $null -ne $secondToken) '200, no challenge, a token' ('status=' + $secondLogin.Status + ' challenge=' + ($null -ne $secondChallenge) + ' token=' + ($null -ne $secondToken))),
        (New-Assertion 'a factor code with no challenge token is refused for the missing challenge and issues no token' ($noChallenge.Status -eq 400 -and $noChallengeFields -contains 'challenge_token' -and $null -eq (ConvertFrom-ApiBody $noChallenge).token) '400 naming challenge_token and no token' ('status=' + $noChallenge.Status + ' fields=' + ($noChallengeFields -join ',') + ' token=' + ($null -ne (ConvertFrom-ApiBody $noChallenge).token))),
        # GET /users/me/factor answers 200 for any signed-in user - enrolled, absent or deleted - so the status code is no
        # assertion about a factor at all: the body is. Nothing is enrolled on this seed and no profile asks for a factor
        # (#694), so enrolled and required are both false and a factor that does not exist has no recovery codes.
        (New-Assertion 'no factor is enrolled for the owner' ($factorBody.data.enrolled -eq $false) $false $factorBody.data.enrolled),
        (New-Assertion 'no profile asks the owner for a factor' ($factorBody.data.required -eq $false) $false $factorBody.data.required),
        (New-Assertion 'a factor that is not enrolled has no recovery codes' ($factorBody.data.recovery_codes_left -eq 0) 0 $factorBody.data.recovery_codes_left)
    )
    return New-CaseResult -Id 'POC-002' -Status 'pass' -Assertions $assertions -Facts @{ cookies = $cookieFacts; capabilities_mfa = $mfa; stored_factor = $factorBody }
}
