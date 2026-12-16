# POC-019 · The API and the worker restart, and the committed state is still there
function Invoke-Wp01Case {
    param($Ctx)
    $fixture = New-PaidInvoiceFixture $Ctx 'POC-019'
    $before = Get-InvoiceState $Ctx $fixture.Owner.Session $fixture.InvoiceId
    Save-Artifact $Ctx 'POC-019' 'before.json' @{ status = $before.Status; body = $before.Raw }

    $restart = Invoke-Compose $Ctx @('restart','api','worker') -AllowFailure
    Save-Artifact $Ctx 'POC-019' 'restart.json' @{ exit = $restart.ExitCode; output = $restart.Output }
    $ready = Wait-Ready $Ctx 180
    Save-Artifact $Ctx 'POC-019' 'readiness.json' @{ ok = $ready.Ok; seconds = $ready.Seconds; status = $ready.Last.Status; body = $ready.Last.Body }

    $again = Connect-Owner $Ctx
    if (-not $again.Ok) {
        return New-CaseResult -Id 'POC-019' -Status 'fail' -Assertions @(
            (New-Assertion 'the restart command succeeds' ($restart.ExitCode -eq 0) 0 $restart.ExitCode),
            (New-Assertion 'the API answers readiness again' $ready.Ok $true $ready.Seconds),
            (New-Assertion 'the owner can sign in after the restart' $false 'a session' 'see POC-002 trace')
        )
    }
    $after = Get-InvoiceState $Ctx $again.Session $fixture.InvoiceId
    Save-Artifact $Ctx 'POC-019' 'after.json' @{ status = $after.Status; body = $after.Raw }

    $assertions = @(
        (New-Assertion 'the restart command succeeds' ($restart.ExitCode -eq 0) 0 $restart.ExitCode),
        (New-Assertion 'readiness returns within 180 seconds' ($ready.Ok -and $ready.Seconds -le 180) '200 within 180s' "$($ready.Ok) at $($ready.Seconds)s"),
        (New-Assertion 'the owner signs in after the restart' $again.Ok 'a session' 'session established'),
        (New-Assertion 'the invoice still reads' ($after.Status -eq 200) 200 $after.Status),
        (New-Assertion 'the paid invoice still shows nothing due' ($null -ne $after.Invoice -and $null -ne $after.Invoice.balance_due -and [double]$after.Invoice.balance_due -eq 0) '0 (present)' $(if ($after.Invoice) { $after.Invoice.balance_due } else { 'no invoice body' }))
    )
    return New-CaseResult -Id 'POC-019' -Status 'pass' -Assertions $assertions -Facts @{ invoice_id = $fixture.InvoiceId; ready_seconds = $ready.Seconds }
}
