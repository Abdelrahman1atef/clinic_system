# POC-007 · Encounter creation: the assigned provider starts the visit, and anyone else is refused
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-007' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
    $provider = Get-OrCreateProvider $Ctx

    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $pCreated = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'Synthetic'; last_name = "Encounter$suffix"; date_of_birth = '1985-09-30'; gender = 'male' }
    $pBody = ConvertFrom-ApiBody $pCreated
    $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }
    $slot = Get-NextSlotToday 30
    if (-not $slot) { $slot = '21:30' }
    $appt = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/appointments' -Body @{ branch_id = $branch.id; patient_id = $patientId; provider_id = $provider.ProviderId; date = (Get-Date).ToString('yyyy-MM-dd'); start_time = $slot; duration = 30 }
    $apptBody = ConvertFrom-ApiBody $appt
    $appointmentId = if ($apptBody.data) { $apptBody.data.id } else { $apptBody.id }
    Save-Artifact $Ctx 'POC-007' 'appointment.json' @{ status = $appt.Status; body = $appt.Body; provider_id = $provider.ProviderId; slot = $slot }

    # The visit is started by the appointment's assigned provider. The owner - not a provider - is refused, and that
    # refusal is recorded rather than avoided, because the wrong session looks like a missing record instead of a refusal.
    $asProvider = Invoke-Api -Session $provider.Session -Method 'POST' -Path '/api/v1/encounters' -Body @{ appointment_id = $appointmentId; chief_complaint = 'Synthetic proof visit' }
    $asOwner = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/encounters' -Body @{ appointment_id = $appointmentId; chief_complaint = 'Synthetic proof visit' }
    Save-Artifact $Ctx 'POC-007' 'create.json' @{ as_provider = @{ status = $asProvider.Status; body = $asProvider.Body }; as_owner = @{ status = $asOwner.Status; body = $asOwner.Body } }
    $encBody = ConvertFrom-ApiBody $asProvider
    $encounterId = if ($encBody.data) { $encBody.data.id } else { $encBody.id }
    $read = $null
    if ($encounterId) { $read = Invoke-Api -Session $provider.Session -Method 'GET' -Path "/api/v1/encounters/$encounterId" }
    Save-Artifact $Ctx 'POC-007' 'readback.json' @{ status = $(if ($read) { $read.Status } else { $null }); body = $(if ($read) { $read.Body } else { $null }) }
    $readBody = if ($read) { ConvertFrom-ApiBody $read } else { $null }
    $readEnc = if ($readBody -and $readBody.data) { $readBody.data } else { $readBody }

    $assertions = @(
        (New-Assertion 'the assigned provider starts the visit' ($asProvider.Status -eq 201) 201 $asProvider.Status),
        (New-Assertion 'the owner, who is not a provider, is refused' ($asOwner.Status -eq 403) 403 $asOwner.Status),
        (New-Assertion 'the encounter reads back to the provider' ($read -and $read.Status -eq 200) 200 $(if ($read) { $read.Status } else { $null })),
        (New-Assertion 'the readback carries the patient' ($readEnc -and $readEnc.patient_id -eq $patientId) $patientId $(if ($readEnc) { $readEnc.patient_id } else { $null }))
    )
    return New-CaseResult -Id 'POC-007' -Status 'pass' -Assertions $assertions -Facts @{ encounter_id = $encounterId; patient_id = $patientId; appointment_id = $appointmentId; owner_refusal = $asOwner.Status }
}
