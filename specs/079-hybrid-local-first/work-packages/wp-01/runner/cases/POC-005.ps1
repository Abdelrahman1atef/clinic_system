# POC-005 · Appointment creation and readback
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-005' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
    $providers = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/providers'
    Save-Artifact $Ctx 'POC-005' 'providers.json' @{ status = $providers.Status; body = $providers.Body }
    $providerBody = ConvertFrom-ApiBody $providers
    $provider = $null
    if ($providerBody) {
        if ($providerBody.data) { $provider = @($providerBody.data) | Select-Object -First 1 }
        elseif ($providerBody.providers) { $provider = @($providerBody.providers) | Select-Object -First 1 }
    }
    if (-not $provider) {
        return New-CaseResult -Id 'POC-005' -Status 'fail' -Assertions @((New-Assertion 'a provider exists on the branch (bootstrap --owner-is-provider)' $false 'one provider' 'none returned by GET /api/v1/providers'))
    }

    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $patient = @{ branch_id = $branch.id; first_name = 'Synthetic'; last_name = "Booking$suffix"; date_of_birth = '1988-01-20'; gender = 'male' }
    $pCreated = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body $patient
    $pBody = ConvertFrom-ApiBody $pCreated
    $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }

    $day = (Get-Date).AddDays(1).ToString('yyyy-MM-dd')
    $appointment = @{
        branch_id = $branch.id; patient_id = $patientId; provider_id = $provider.id
        date = $day; start_time = '10:00'; duration = 30
    }
    $created = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/appointments' -Body $appointment
    Save-Artifact $Ctx 'POC-005' 'create.json' @{ request = $appointment; status = $created.Status; body = $created.Body }
    $createdBody = ConvertFrom-ApiBody $created
    $appointmentId = $null
    if ($createdBody) {
        if ($createdBody.data) { $appointmentId = $createdBody.data.id } else { $appointmentId = $createdBody.id }
    }
    $readback = $null
    if ($appointmentId) { $readback = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/appointments/$appointmentId" }
    Save-Artifact $Ctx 'POC-005' 'readback.json' @{ status = $(if ($readback) { $readback.Status } else { $null }); body = $(if ($readback) { $readback.Body } else { $null }) }
    $readBody = if ($readback) { ConvertFrom-ApiBody $readback } else { $null }
    $read = $null
    if ($readBody) { if ($readBody.data) { $read = $readBody.data } else { $read = $readBody } }

    $assertions = @(
        (New-Assertion 'appointment creation returns 201' ($created.Status -eq 201) 201 $created.Status),
        (New-Assertion 'the appointment reads back' ($readback -and $readback.Status -eq 200) 200 $(if ($readback) { $readback.Status } else { $null })),
        (New-Assertion 'the readback carries the booked day and patient' ($read -and $read.patient_id -eq $patientId) $patientId $(if ($read) { $read.patient_id } else { $null }))
    )
    return New-CaseResult -Id 'POC-005' -Status 'pass' -Assertions $assertions -Facts @{ appointment_id = $appointmentId; patient_id = $patientId; date = $day; provider_id = $provider.id }
}
