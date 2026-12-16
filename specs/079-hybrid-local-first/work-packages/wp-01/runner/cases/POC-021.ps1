# POC-021 · PostgreSQL restarts and the clinic's data is intact
function Invoke-Wp01Case {
    param($Ctx)
    $fixture = New-PaidInvoiceFixture $Ctx 'POC-021'
    $before = Get-InvoiceState $Ctx $fixture.Owner.Session $fixture.InvoiceId

    $restart = Invoke-Compose $Ctx @('restart','postgres') -AllowFailure
    Save-Artifact $Ctx 'POC-021' 'restart.json' @{ exit = $restart.ExitCode; output = $restart.Output }
    $ready = Wait-Ready $Ctx 180
    Save-Artifact $Ctx 'POC-021' 'readiness.json' @{ ok = $ready.Ok; seconds = $ready.Seconds; status = $ready.Last.Status }

    $again = Connect-Owner $Ctx
    if (-not $again.Ok) { return New-CaseResult -Id 'POC-021' -Status 'fail' -Assertions @((New-Assertion 'the owner can sign in after the database restart' $false 'a session' 'see POC-002 trace')) }
    $after = Get-InvoiceState $Ctx $again.Session $fixture.InvoiceId
    $search = Invoke-Api -Session $again.Session -Method 'GET' -Path ("/api/v1/patients/search?q=" + [uri]::EscapeDataString($fixture.Surname))
    Save-Artifact $Ctx 'POC-021' 'after.json' @{ invoice = $after.Raw; search = $search.Body }

    $assertions = @(
        (New-Assertion 'the database restart command succeeds' ($restart.ExitCode -eq 0) 0 $restart.ExitCode),
        (New-Assertion 'readiness returns within 180 seconds' ($ready.Ok -and $ready.Seconds -le 180) '200 within 180s' "$($ready.Ok) at $($ready.Seconds)s"),
        (New-Assertion 'the paid invoice is still there with nothing due' ($after.Status -eq 200 -and $null -ne $after.Invoice -and $null -ne $after.Invoice.balance_due -and [double]$after.Invoice.balance_due -eq 0) '200 and a present 0' "$($after.Status) and $(if ($after.Invoice) { $after.Invoice.balance_due } else { 'no invoice body' })"),
        (New-Assertion 'the patient is still searchable' ($search.Body -match $fixture.Surname) $true ($search.Body -match $fixture.Surname))
    )
    return New-CaseResult -Id 'POC-021' -Status 'pass' -Assertions $assertions -Facts @{ invoice_id = $fixture.InvoiceId; ready_seconds = $ready.Seconds }
}
