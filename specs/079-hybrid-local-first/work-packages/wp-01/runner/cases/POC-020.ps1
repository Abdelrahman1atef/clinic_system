# POC-020 · Financial reconciliation survives the restart: one payment, nothing due, no duplicate
function Invoke-Wp01Case {
    param($Ctx)
    $fixture = New-PaidInvoiceFixture $Ctx 'POC-020'
    $before = Get-InvoiceState $Ctx $fixture.Owner.Session $fixture.InvoiceId
    $paymentsBefore = Invoke-Api -Session $fixture.Owner.Session -Method 'GET' -Path "/api/v1/payments?invoice_id=$($fixture.InvoiceId)"
    Save-Artifact $Ctx 'POC-020' 'before.json' @{ invoice = $before.Raw; payments = $paymentsBefore.Body }

    $restart = Invoke-Compose $Ctx @('restart','api','worker') -AllowFailure
    $ready = Wait-Ready $Ctx 180
    $again = Connect-Owner $Ctx
    if (-not $again.Ok) { return New-CaseResult -Id 'POC-020' -Status 'fail' -Assertions @((New-Assertion 'the owner can sign in after the restart' $false 'a session' 'see POC-002 trace')) }

    $after = Get-InvoiceState $Ctx $again.Session $fixture.InvoiceId
    $paymentsAfter = Invoke-Api -Session $again.Session -Method 'GET' -Path "/api/v1/payments?invoice_id=$($fixture.InvoiceId)"
    Save-Artifact $Ctx 'POC-020' 'after.json' @{ invoice = $after.Raw; payments = $paymentsAfter.Body }
    $count = ([regex]::Matches($paymentsAfter.Body, '"id"')).Count

    $assertions = @(
        (New-Assertion 'readiness returns after the restart' ($ready.Ok) $true $ready.Seconds),
        (New-Assertion 'the invoice total is unchanged' ($before.Invoice.total -eq $after.Invoice.total) $before.Invoice.total $after.Invoice.total),
        (New-Assertion 'nothing is due after the restart' ([double]$after.Invoice.balance_due -eq 0) 0 $after.Invoice.balance_due),
        (New-Assertion 'exactly one payment is recorded against the invoice' ($count -eq 1) 1 $count)
    )
    return New-CaseResult -Id 'POC-020' -Status 'pass' -Assertions $assertions -Facts @{ invoice_id = $fixture.InvoiceId; payment_rows = $count }
}
