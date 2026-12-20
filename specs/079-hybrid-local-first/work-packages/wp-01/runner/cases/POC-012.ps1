# POC-012 · Accounting recovery: a payment reaches the books through the durable event path, once
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-012' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }

    # A book is required before the trial balance answers: cutover at the start of the current month, a chart that can
    # carry a cash receipt (drawer, receivable, revenue, tax) and opening equity so the book balances.
    $cutover = (Get-Date -Day 1).ToString('yyyy-MM-dd')
    $accounts = @(
        @{ code = 'DRAWER';     name_en = 'Cash drawer';        name_ar = 'الصندوق';         statement_key = 'cash';        type = 'asset';     source_mapping = 'cash_drawer';        is_control = $false },
        @{ code = 'PATIENT_AR'; name_en = 'Patient receivable'; name_ar = 'ذمم المرضى';      statement_key = 'receivables'; type = 'asset';     source_mapping = 'patient_receivable'; is_control = $false },
        @{ code = 'REVENUE';    name_en = 'Service revenue';    name_ar = 'إيرادات الخدمات'; statement_key = 'revenue';     type = 'revenue';   source_mapping = 'service_revenue';    is_control = $false },
        @{ code = 'VAT';        name_en = 'Tax payable';        name_ar = 'ضريبة مستحقة';    statement_key = 'tax';         type = 'liability'; source_mapping = 'tax_payable';        is_control = $false },
        @{ code = 'RECV_TAX';   name_en = 'Recoverable tax';    name_ar = 'ضريبة مستردة';    statement_key = 'tax';         type = 'asset';     source_mapping = 'recoverable_tax';    is_control = $false },
        @{ code = 'OPENING';    name_en = 'Opening equity';     name_ar = 'رصيد افتتاحي';    statement_key = 'equity';      type = 'equity';    source_mapping = 'opening_equity';     is_control = $false }
    )
    $book = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/accounting/book' -Body @{
        cutover_day = $cutover; fiscal_start_month = 1; stock_method = 'fifo'; accounts = $accounts
    }
    Save-Artifact $Ctx 'POC-012' 'book.json' @{ request_cutover = $cutover; status = $book.Status; body = $book.Body }
    $bookRead = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/accounting/book'
    Save-Artifact $Ctx 'POC-012' 'book-read.json' @{ status = $bookRead.Status; body = $bookRead.Body }

    # #133: a book that exists is not a book that records. The ledger answers only once the book is activated, and activation is what posts the
    # opening record - so this case sets its own precondition here, with a zero opening: exactly what the app's own "Activate with zero opening
    # balances" sends. Without it the trial balance answers 404 accounting.book_not_activated on all 24 polls, $lagSeconds stays null, and the two
    # assertions below can never pass on a fresh stack.
    $bookBody = ConvertFrom-ApiBody $book
    $bookId = if ($bookBody.data) { $bookBody.data.id } else { $bookBody.id }
    $opening = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/accounting/openings' -Body @{
        bookId = $bookId; lines = @(); items = @()
    }
    Save-Artifact $Ctx 'POC-012' 'opening.json' @{ status = $opening.Status; body = $opening.Body }

    # The money: a fresh patient, an issued invoice, a cash payment - the same path POC-011 walks.
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $pCreated = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'Synthetic'; last_name = "Recovery$suffix"; date_of_birth = '1987-12-01'; gender = 'male' }
    $pBody = ConvertFrom-ApiBody $pCreated
    $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }
    $invoice = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/invoices' -Body @{ patient_id = $patientId; items = @(@{ description = 'Consultation'; quantity = 1; unit_price = 300 }) }
    $invBody = ConvertFrom-ApiBody $invoice
    $invoiceId = if ($invBody.data) { $invBody.data.id } else { $invBody.id }
    $issued = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/invoices/$invoiceId/issue" -Body @{ }
    $before = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/invoices/$invoiceId"
    $beforeBody = ConvertFrom-ApiBody $before
    $beforeInv = if ($beforeBody.data) { $beforeBody.data } else { $beforeBody }
    $due = if ($beforeInv -and $null -ne $beforeInv.balance_due) { $beforeInv.balance_due } else { 300 }

    $paidAt = Get-Date
    $payment = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/invoices/$invoiceId/payments" -Body @{ amount = $due; payment_method = 'cash' } -Headers @{ 'Idempotency-Key' = [guid]::NewGuid().ToString() }
    Save-Artifact $Ctx 'POC-012' 'payment.json' @{ status = $payment.Status; body = $payment.Body; amount = $due }

    # Recovery lag: poll the books until the receipt is in them, up to the two minutes the frozen budget allows.
    $through = (Get-Date).ToString('yyyy-MM-dd')
    $reportPath = "/api/v1/accounting/reports/trial_balance?from=$cutover&through=$through"
    $lagSeconds = $null
    $report = $null
    for ($i = 0; $i -lt 24; $i++) {
        $report = Invoke-Api -Session $owner.Session -Method 'GET' -Path $reportPath
        $elapsed = [int]((Get-Date) - $paidAt).TotalSeconds
        if ($report.Status -eq 200 -and $report.Body -match [regex]::Escape([string][double]$due)) { $lagSeconds = $elapsed; break }
        Start-Sleep -Seconds 5
    }
    Save-Artifact $Ctx 'POC-012' 'trial-balance.json' @{ status = $(if ($report) { $report.Status } else { $null }); lag_seconds = $lagSeconds; body = $(if ($report) { $report.Body } else { $null }) }

    # No duplicate posting: a second read a few seconds later must show the same books.
    Start-Sleep -Seconds 5
    $again = Invoke-Api -Session $owner.Session -Method 'GET' -Path $reportPath
    Save-Artifact $Ctx 'POC-012' 'trial-balance-again.json' @{ status = $again.Status; body = $again.Body }
    $pending = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/accounting/events?status=pending'
    Save-Artifact $Ctx 'POC-012' 'events-pending.json' @{ status = $pending.Status; body = $pending.Body }
    $pendingBody = ConvertFrom-ApiBody $pending
    $pendingRows = @()
    if ($pendingBody) {
        if ($pendingBody.data) { $pendingRows = @($pendingBody.data) }
        elseif ($pendingBody.events) { $pendingRows = @($pendingBody.events) }
        elseif ($pendingBody -is [array]) { $pendingRows = @($pendingBody) }
    }

    $assertions = @(
        (New-Assertion 'the accounting book is set up' ($book.Status -eq 200 -or $book.Status -eq 201) '200 or 201' $book.Status),
        (New-Assertion 'the book is activated with its zero opening' ($opening.Status -eq 200 -or $opening.Status -eq 201) '200 or 201' $opening.Status),
        (New-Assertion 'the payment is accepted' ($payment.Status -eq 200 -or $payment.Status -eq 201) '200 or 201' $payment.Status),
        (New-Assertion 'the receipt reaches the trial balance' ($null -ne $lagSeconds) 'within 120 seconds' $(if ($null -ne $lagSeconds) { "$lagSeconds seconds" } else { 'not seen in 120 seconds' })),
        (New-Assertion 'recovery lag is inside the two-minute budget' ($null -ne $lagSeconds -and $lagSeconds -le 120) 'at most 120 seconds' $lagSeconds),
        (New-Assertion 'the second read shows the same books (no duplicate posting)' ($again.Status -eq 200 -and $again.Body -eq $report.Body) 'identical body' ($again.Body -eq $report.Body)),
        (New-Assertion 'no accounting event is left pending' ($pending.Status -eq 200 -and $pendingRows.Count -eq 0) 'an empty collection' "$($pending.Status) with $($pendingRows.Count) rows")
    )
    return New-CaseResult -Id 'POC-012' -Status 'pass' -Assertions $assertions -Facts @{ invoice_id = $invoiceId; amount = $due; lag_seconds = $lagSeconds; cutover_day = $cutover }
}
