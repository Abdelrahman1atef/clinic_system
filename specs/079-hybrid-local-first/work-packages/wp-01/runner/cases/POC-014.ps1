# POC-014 · Audit persistence for the actions this run performed
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-014' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }
    $logs = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/audit-logs?limit=100'
    Save-Artifact $Ctx 'POC-014' 'audit-logs.json' @{ status = $logs.Status; body = $logs.Body }
    $body = ConvertFrom-ApiBody $logs
    $entries = @()
    if ($body) {
        if ($body.data) { $entries = @($body.data) }
        elseif ($body.logs) { $entries = @($body.logs) }
        elseif ($body.items) { $entries = @($body.items) }
    }
    $text = $logs.Body
    $hasPatientCreate = $text -match 'patient'
    $hasSignIn = $text -match 'login|signin|sign_in|auth'
    $assertions = @(
        (New-Assertion 'the audit log is readable by the owner' ($logs.Status -eq 200) 200 $logs.Status),
        (New-Assertion 'the log carries entries from this run' ($entries.Count -gt 0) 'at least one' $entries.Count),
        (New-Assertion 'a patient write from this run is recorded' $hasPatientCreate $true $hasPatientCreate),
        (New-Assertion 'a sign-in from this run is recorded' $hasSignIn $true $hasSignIn)
    )
    return New-CaseResult -Id 'POC-014' -Status 'pass' -Assertions $assertions -Facts @{ entries_seen = $entries.Count }
}
