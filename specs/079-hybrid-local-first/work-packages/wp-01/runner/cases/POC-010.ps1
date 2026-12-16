# POC-010 · Invoice creation and issue
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-010' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $pCreated = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'Synthetic'; last_name = "Invoice$suffix"; date_of_birth = '1996-07-07'; gender = 'female' }
    $pBody = ConvertFrom-ApiBody $pCreated
    $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }

    $invoice = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/invoices' -Body @{ patient_id = $patientId; items = @(@{ description = 'Consultation'; quantity = 1; unit_price = 300 }) }
    Save-Artifact $Ctx 'POC-010' 'create.json' @{ status = $invoice.Status; body = $invoice.Body }
    $invBody = ConvertFrom-ApiBody $invoice
    $invoiceId = if ($invBody.data) { $invBody.data.id } else { $invBody.id }
    $issued = $null
    if ($invoiceId) { $issued = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/invoices/$invoiceId/issue" -Body @{ } }
    Save-Artifact $Ctx 'POC-010' 'issue.json' @{ status = $(if ($issued) { $issued.Status } else { $null }); body = $(if ($issued) { $issued.Body } else { $null }) }
    $read = $null
    if ($invoiceId) { $read = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/invoices/$invoiceId" }
    Save-Artifact $Ctx 'POC-010' 'readback.json' @{ status = $(if ($read) { $read.Status } else { $null }); body = $(if ($read) { $read.Body } else { $null }) }
    $readBody = if ($read) { ConvertFrom-ApiBody $read } else { $null }
    $readInv = if ($readBody -and $readBody.data) { $readBody.data } else { $readBody }
    $statusText = "$(if ($readInv) { $readInv.status } else { '' })"
    $total = if ($readInv) { $readInv.total } else { $null }

    $assertions = @(
        (New-Assertion 'the invoice is created' ($invoice.Status -eq 201) 201 $invoice.Status),
        (New-Assertion 'the invoice issues' ($issued -and ($issued.Status -eq 200 -or $issued.Status -eq 201)) '200 or 201' $(if ($issued) { $issued.Status } else { 'no invoice id' })),
        (New-Assertion 'the invoice reads as issued' ($statusText -match 'issu') 'an issued status' $statusText),
        (New-Assertion 'the total carries the line (300 plus VAT)' ($null -ne $total -and [double]$total -ge 300) 'at least 300' $total)
    )
    return New-CaseResult -Id 'POC-010' -Status 'pass' -Assertions $assertions -Facts @{ invoice_id = $invoiceId; status = $statusText; total = $total }
}
