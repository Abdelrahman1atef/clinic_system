# POC-007 · Encounter creation from a booked visit
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-007' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
    $providers = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/providers'
    $providerBody = ConvertFrom-ApiBody $providers
    $provider = if ($providerBody.data) { @($providerBody.data) | Select-Object -First 1 } else { @($providerBody.providers) | Select-Object -First 1 }

    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $pCreated = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'Synthetic'; last_name = "Encounter$suffix"; date_of_birth = '1985-09-30'; gender = 'male' }
    $pBody = ConvertFrom-ApiBody $pCreated
    $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }
    $today = (Get-Date).ToString('yyyy-MM-dd')
    $appt = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/appointments' -Body @{ branch_id = $branch.id; patient_id = $patientId; provider_id = $provider.id; date = $today; start_time = '11:00'; duration = 30 }
    $apptBody = ConvertFrom-ApiBody $appt
    $appointmentId = if ($apptBody.data) { $apptBody.data.id } else { $apptBody.id }
    Save-Artifact $Ctx 'POC-007' 'appointment.json' @{ status = $appt.Status; body = $appt.Body }

    $enc = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/encounters' -Body @{ appointment_id = $appointmentId; chief_complaint = 'Synthetic proof visit' }
    Save-Artifact $Ctx 'POC-007' 'create.json' @{ status = $enc.Status; body = $enc.Body }
    $encBody = ConvertFrom-ApiBody $enc
    $encounterId = if ($encBody.data) { $encBody.data.id } else { $encBody.id }
    $read = $null
    if ($encounterId) { $read = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/encounters/$encounterId" }
    Save-Artifact $Ctx 'POC-007' 'readback.json' @{ status = $(if ($read) { $read.Status } else { $null }); body = $(if ($read) { $read.Body } else { $null }) }
    $readBody = if ($read) { ConvertFrom-ApiBody $read } else { $null }
    $readEnc = if ($readBody -and $readBody.data) { $readBody.data } else { $readBody }

    $assertions = @(
        (New-Assertion 'the encounter is created for the appointment' ($enc.Status -eq 201) 201 $enc.Status),
        (New-Assertion 'the encounter reads back' ($read -and $read.Status -eq 200) 200 $(if ($read) { $read.Status } else { $null })),
        (New-Assertion 'the readback carries the patient' ($readEnc -and $readEnc.patient_id -eq $patientId) $patientId $(if ($readEnc) { $readEnc.patient_id } else { $null }))
    )
    return New-CaseResult -Id 'POC-007' -Status 'pass' -Assertions $assertions -Facts @{ encounter_id = $encounterId; patient_id = $patientId; appointment_id = $appointmentId }
}
