# POC-006 · Check-in and the waiting room
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-006' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
    $providers = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/providers'
    $providerBody = ConvertFrom-ApiBody $providers
    $provider = if ($providerBody.data) { @($providerBody.data) | Select-Object -First 1 } else { @($providerBody.providers) | Select-Object -First 1 }

    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $pCreated = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'Synthetic'; last_name = "Waiting$suffix"; date_of_birth = '1991-06-05'; gender = 'female' }
    $pBody = ConvertFrom-ApiBody $pCreated
    $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }
    $today = (Get-Date).ToString('yyyy-MM-dd')
    # A slot already in the past is a clock failure, not a clinic failure: take the next quarter-hour that is still ahead.
    $slot = Get-NextSlotToday 30
    if (-not $slot) { $slot = '23:45' }
    Save-Artifact $Ctx 'POC-006' 'slot.json' @{ booked_for = $slot; date = $today }
    $created = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/appointments' -Body @{
        branch_id = $branch.id; patient_id = $patientId; provider_id = $provider.id; date = $today; start_time = $slot; duration = 30
    }
    $createdBody = ConvertFrom-ApiBody $created
    $appointmentId = if ($createdBody.data) { $createdBody.data.id } else { $createdBody.id }
    Save-Artifact $Ctx 'POC-006' 'appointment.json' @{ status = $created.Status; body = $created.Body }

    $checkIn = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/appointments/$appointmentId/check-in" -Body @{ }
    Save-Artifact $Ctx 'POC-006' 'check-in.json' @{ status = $checkIn.Status; body = $checkIn.Body }
    $readback = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/appointments/$appointmentId"
    Save-Artifact $Ctx 'POC-006' 'readback.json' @{ status = $readback.Status; body = $readback.Body }
    $readBody = ConvertFrom-ApiBody $readback
    $read = if ($readBody.data) { $readBody.data } else { $readBody }
    $statusText = "$(if ($read) { $read.status } else { '' })"

    $assertions = @(
        (New-Assertion 'the appointment exists for today' ($created.Status -eq 201) 201 $created.Status),
        (New-Assertion 'check-in is accepted' ($checkIn.Status -eq 200 -or $checkIn.Status -eq 201) '200 or 201' $checkIn.Status),
        (New-Assertion 'the appointment now reads as checked in or waiting' ($statusText -match 'check|wait|arriv') 'a checked-in or waiting status' $statusText)
    )
    return New-CaseResult -Id 'POC-006' -Status 'pass' -Assertions $assertions -Facts @{ appointment_id = $appointmentId; status = $statusText; slot = $slot }
}
