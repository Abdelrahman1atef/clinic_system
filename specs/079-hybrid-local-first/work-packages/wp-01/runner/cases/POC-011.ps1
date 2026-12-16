# POC-011 · Payment against the issued invoice, and the receipt
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-011' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $pCreated = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'Synthetic'; last_name = "Payment$suffix"; date_of_birth = '1990-03-03'; gender = 'male' }
    $pBody = ConvertFrom-ApiBody $pCreated
    $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }
    $invoice = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/invoices' -Body @{ patient_id = $patientId; items = @(@{ description = 'Consultation'; quantity = 1; unit_price = 300 }) }
    $invBody = ConvertFrom-ApiBody $invoice
    $invoiceId = if ($invBody.data) { $invBody.data.id } else { $invBody.id }
    $issued = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/invoices/$invoiceId/issue" -Body @{ }
    Save-Artifact $Ctx 'POC-011' 'issue.json' @{ status = $issued.Status; body = $issued.Body }

    $before = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/invoices/$invoiceId"
    $beforeBody = ConvertFrom-ApiBody $before
    $beforeInv = if ($beforeBody.data) { $beforeBody.data } else { $beforeBody }
    $due = if ($beforeInv) { $beforeInv.balance_due } else { $null }
    if ($null -eq $due) { $due = 300 }
    Save-Artifact $Ctx 'POC-011' 'invoice-before.json' @{ status = $before.Status; body = $before.Body }

    # The same request replayed with the same Idempotency-Key must not post the money twice. That is the duplicate-posting
    # answer at the payment layer, and POC-020 holds it across a restart.
    $idempotencyKey = [guid]::NewGuid().ToString()
    $payment = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/invoices/$invoiceId/payments" -Body @{ amount = $due; payment_method = 'cash' } -Headers @{ 'Idempotency-Key' = $idempotencyKey }
    $replay = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/invoices/$invoiceId/payments" -Body @{ amount = $due; payment_method = 'cash' } -Headers @{ 'Idempotency-Key' = $idempotencyKey }
    Save-Artifact $Ctx 'POC-011' 'payment.json' @{ status = $payment.Status; body = $payment.Body; idempotency_key = $idempotencyKey; replay_status = $replay.Status; replay_body = $replay.Body }
    $payBody = ConvertFrom-ApiBody $payment
    $paymentId = if ($payBody.data) { $payBody.data.id } else { $payBody.id }
    $after = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/invoices/$invoiceId"
    Save-Artifact $Ctx 'POC-011' 'invoice-after.json' @{ status = $after.Status; body = $after.Body }
    $afterBody = ConvertFrom-ApiBody $after
    $afterInv = if ($afterBody.data) { $afterBody.data } else { $afterBody }
    $afterDue = if ($afterInv) { $afterInv.balance_due } else { $null }
    $ticket = $null
    if ($paymentId) { $ticket = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/payments/$paymentId/ticket" }
    Save-Artifact $Ctx 'POC-011' 'ticket.json' @{ status = $(if ($ticket) { $ticket.Status } else { $null }); body = $(if ($ticket) { $ticket.Body } else { $null }) }

    # Exactly one payment row: the replay must not have created a second.
    $paymentsList = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/payments?invoice_id=$invoiceId"
    Save-Artifact $Ctx 'POC-011' 'payments.json' @{ status = $paymentsList.Status; body = $paymentsList.Body }
    $payBody2 = ConvertFrom-ApiBody $paymentsList
    $payRows = @()
    if ($payBody2) {
        if ($payBody2.data) { $payRows = @($payBody2.data) }
        elseif ($payBody2.payments) { $payRows = @($payBody2.payments) }
        elseif ($payBody2 -is [array]) { $payRows = @($payBody2) }
    }
    $assertions = @(
        (New-Assertion 'the payment is accepted' ($payment.Status -eq 200 -or $payment.Status -eq 201) '200 or 201' $payment.Status),
        (New-Assertion 'the invoice balance falls to zero' ($null -ne $afterDue -and [double]$afterDue -eq 0) '0 (present)' $afterDue),
        (New-Assertion 'the replayed request does not post the money twice' ($paymentsList.Status -eq 200 -and $payRows.Count -eq 1) 'one payment row' "$($payRows.Count) rows on status $($paymentsList.Status)"),
        (New-Assertion 'the receipt ticket renders' ($ticket -and $ticket.Status -eq 200) 200 $(if ($ticket) { $ticket.Status } else { 'no payment id' }))
    )
    return New-CaseResult -Id 'POC-011' -Status 'pass' -Assertions $assertions -Facts @{ invoice_id = $invoiceId; payment_id = $paymentId; amount = $due }
}
