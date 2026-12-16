# POC-001 · API and worker start, readiness is real
function Invoke-Wp01Case {
    param($Ctx)
    $anon = New-ApiSession $Ctx.BaseUrl
    $health = Invoke-Api -Session $anon -Method 'GET' -Path '/health'
    $ready = Invoke-Api -Session $anon -Method 'GET' -Path '/health/ready'
    Save-Artifact $Ctx 'POC-001' 'health.json' @{ status = $health.Status; body = $health.Body }
    Save-Artifact $Ctx 'POC-001' 'ready.json' @{ status = $ready.Status; body = $ready.Body }
    $assertions = @(
        (New-Assertion 'GET /health answers 200' ($health.Status -eq 200) 200 $health.Status),
        (New-Assertion 'GET /health/ready answers 200 (database and redis reachable)' ($ready.Status -eq 200) 200 $ready.Status)
    )
    return New-CaseResult -Id 'POC-001' -Status 'pass' -Assertions $assertions -Facts @{ base_url = $Ctx.BaseUrl }
}
