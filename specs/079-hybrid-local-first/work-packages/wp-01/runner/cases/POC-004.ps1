# POC-004 · Patient registration and search
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-004' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }

    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $patient = @{
        branch_id = $branch.id
        first_name = 'Synthetic'
        last_name = "Patient$suffix"
        first_name_ar = 'سلمى'
        last_name_ar = 'اختبار'
        date_of_birth = '1990-04-12'
        gender = 'female'
        phone = "+2010$suffix$((Get-Random -Minimum 10000 -Maximum 99999))"
    }
    $created = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body $patient
    Save-Artifact $Ctx 'POC-004' 'create.json' @{ request = $patient; status = $created.Status; body = $created.Body }
    $createdBody = ConvertFrom-ApiBody $created
    $patientId = $null
    if ($createdBody) {
        if ($createdBody.PSObject.Properties.Name -contains 'id') { $patientId = $createdBody.id }
        elseif ($createdBody.data -and $createdBody.data.PSObject.Properties.Name -contains 'id') { $patientId = $createdBody.data.id }
    }

    $search = Invoke-Api -Session $owner.Session -Method 'GET' -Path ("/api/v1/patients/search?q=" + [uri]::EscapeDataString($patient.last_name))
    Save-Artifact $Ctx 'POC-004' 'search.json' @{ status = $search.Status; body = $search.Body }
    $searchBody = ConvertFrom-ApiBody $search
    $hits = @()
    if ($searchBody) {
        if ($searchBody.data) { $hits = @($searchBody.data) }
        elseif ($searchBody.patients) { $hits = @($searchBody.patients) }
        elseif ($searchBody -is [array]) { $hits = @($searchBody) }
    }

    $readback = $null
    if ($patientId) { $readback = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/patients/$patientId" }
    Save-Artifact $Ctx 'POC-004' 'readback.json' @{ status = $(if ($readback) { $readback.Status } else { $null }); body = $(if ($readback) { $readback.Body } else { $null }) }
    $readBody = if ($readback) { ConvertFrom-ApiBody $readback } else { $null }
    $readPatient = $null
    if ($readBody) { if ($readBody.data) { $readPatient = $readBody.data } else { $readPatient = $readBody } }

    $assertions = @(
        (New-Assertion 'registration returns 201' ($created.Status -eq 201) 201 $created.Status),
        (New-Assertion 'search by surname returns exactly the new patient' ($hits.Count -eq 1 -and $hits[0].last_name -eq $patient.last_name) "one record with last_name $($patient.last_name)" $(if ($hits.Count -gt 0) { "$($hits.Count) record(s), first last_name $(if ($hits[0].last_name) { $hits[0].last_name } else { 'absent' })" } else { 'no records' })),
        (New-Assertion 'the record reads back with its Arabic name intact' ($readPatient -and $readPatient.first_name_ar -eq 'سلمى') 'سلمى' $(if ($readPatient) { $readPatient.first_name_ar } else { $null }))
    )
    return New-CaseResult -Id 'POC-004' -Status 'pass' -Assertions $assertions -Facts @{ patient_id = $patientId; branch_id = $branch.id }
}
