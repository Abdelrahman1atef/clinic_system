# POC-022 · Redis restarts: the service recovers and no committed money is lost
function Invoke-Wp01Case {
    param($Ctx)
    $fixture = New-PaidInvoiceFixture $Ctx 'POC-022'
    $before = Get-InvoiceState $Ctx $fixture.Owner.Session $fixture.InvoiceId

    $restart = Invoke-Compose $Ctx @('restart','redis') -AllowFailure
    Save-Artifact $Ctx 'POC-022' 'restart.json' @{ exit = $restart.ExitCode; output = $restart.Output }
    $ready = Wait-Ready $Ctx 180
    Save-Artifact $Ctx 'POC-022' 'readiness.json' @{ ok = $ready.Ok; seconds = $ready.Seconds; status = $ready.Last.Status }

    $again = Connect-Owner $Ctx
    if (-not $again.Ok) { return New-CaseResult -Id 'POC-022' -Status 'fail' -Assertions @((New-Assertion 'the owner can sign in after the cache restart' $false 'a session' 'see POC-002 trace')) }
    $after = Get-InvoiceState $Ctx $again.Session $fixture.InvoiceId
    $pending = Invoke-Api -Session $again.Session -Method 'GET' -Path '/api/v1/accounting/events?status=pending'
    Save-Artifact $Ctx 'POC-022' 'after.json' @{ invoice = $after.Raw; pending_events = $pending.Body }
    $pendingBody = ConvertFrom-ApiBody $pending
    $pendingRows = @()
    if ($pendingBody) {
        if ($pendingBody.data) { $pendingRows = @($pendingBody.data) }
        elseif ($pendingBody.events) { $pendingRows = @($pendingBody.events) }
        elseif ($pendingBody -is [array]) { $pendingRows = @($pendingBody) }
    }

    $assertions = @(
        (New-Assertion 'the cache restart command succeeds' ($restart.ExitCode -eq 0) 0 $restart.ExitCode),
        (New-Assertion 'readiness returns within 180 seconds' ($ready.Ok -and $ready.Seconds -le 180) '200 within 180s' "$($ready.Ok) at $($ready.Seconds)s"),
        (New-Assertion 'the payment taken before the restart is still there' ($after.Status -eq 200 -and $null -ne $after.Invoice -and $null -ne $after.Invoice.balance_due -and [double]$after.Invoice.balance_due -eq 0) '200 and a present 0' "$($after.Status) and $(if ($after.Invoice) { $after.Invoice.balance_due } else { 'no invoice body' })"),
        (New-Assertion 'no accounting event is stranded in the queue' ($pending.Status -eq 200 -and $pendingRows.Count -eq 0) 'an empty collection' "$($pending.Status) with $($pendingRows.Count) rows")
    )
    return New-CaseResult -Id 'POC-022' -Status 'pass' -Assertions $assertions -Facts @{ invoice_id = $fixture.InvoiceId; ready_seconds = $ready.Seconds }
}
