# POC-009 · Treatment on the encounter, then completion
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-009' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
    $providers = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/providers'
    $providerBody = ConvertFrom-ApiBody $providers
    $provider = if ($providerBody.data) { @($providerBody.data) | Select-Object -First 1 } else { @($providerBody.providers) | Select-Object -First 1 }
    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $pCreated = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'Synthetic'; last_name = "Treatment$suffix"; date_of_birth = '1979-11-11'; gender = 'male' }
    $pBody = ConvertFrom-ApiBody $pCreated
    $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }
    $appt = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/appointments' -Body @{ branch_id = $branch.id; patient_id = $patientId; provider_id = $provider.id; date = (Get-Date).ToString('yyyy-MM-dd'); start_time = '12:00'; duration = 30 }
    $apptBody = ConvertFrom-ApiBody $appt
    $appointmentId = if ($apptBody.data) { $apptBody.data.id } else { $apptBody.id }
    $enc = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/encounters' -Body @{ appointment_id = $appointmentId }
    $encBody = ConvertFrom-ApiBody $enc
    $encounterId = if ($encBody.data) { $encBody.data.id } else { $encBody.id }

    $procedure = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/encounters/$encounterId/procedures" -Body @{ name = 'Composite filling'; unit_price = 450; quantity = 1; tooth_number = 16 }
    Save-Artifact $Ctx 'POC-009' 'procedure.json' @{ status = $procedure.Status; body = $procedure.Body }
    $complete = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/encounters/$encounterId/complete" -Body @{ }
    Save-Artifact $Ctx 'POC-009' 'complete.json' @{ status = $complete.Status; body = $complete.Body }
    $read = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/encounters/$encounterId"
    Save-Artifact $Ctx 'POC-009' 'readback.json' @{ status = $read.Status; body = $read.Body }
    $readBody = ConvertFrom-ApiBody $read
    $readEnc = if ($readBody.data) { $readBody.data } else { $readBody }
    $statusText = "$(if ($readEnc) { $readEnc.status } else { '' })"
    $procedures = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/encounters/$encounterId/procedures"
    Save-Artifact $Ctx 'POC-009' 'procedures.json' @{ status = $procedures.Status; body = $procedures.Body }

    $assertions = @(
        (New-Assertion 'a procedure is accepted on the encounter' ($procedure.Status -eq 200 -or $procedure.Status -eq 201) '200 or 201' $procedure.Status),
        (New-Assertion 'the encounter completes' ($complete.Status -eq 200 -or $complete.Status -eq 201) '200 or 201' $complete.Status),
        (New-Assertion 'the encounter reads as completed' ($statusText -match 'complet') 'a completed status' $statusText),
        (New-Assertion 'the procedure is listed on the encounter' ($procedures.Body -match 'Composite filling') $true ($procedures.Body -match 'Composite filling'))
    )
    return New-CaseResult -Id 'POC-009' -Status 'pass' -Assertions $assertions -Facts @{ encounter_id = $encounterId; status = $statusText }
}
