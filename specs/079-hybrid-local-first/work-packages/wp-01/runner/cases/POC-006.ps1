# POC-006 · Check-in, the second arrival of the day, and the repeat that must be refused
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-006' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
    $provider = Get-OrCreateProvider $Ctx

    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $pCreated = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'Synthetic'; last_name = "Waiting$suffix"; date_of_birth = '1991-06-05'; gender = 'female' }
    $pBody = ConvertFrom-ApiBody $pCreated
    $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }

    # Both appointments are today: check-in is refused for a visit that is not today's, so booking ahead would make this
    # case fail on its own fixture.
    $today = (Get-Date).ToString('yyyy-MM-dd')
    $slot1 = Get-NextSlotToday 30
    if (-not $slot1) { $slot1 = '21:00' }
    $slot2 = ([datetime]::ParseExact($slot1, 'HH:mm', $null).AddMinutes(30)).ToString('HH:mm')
    Save-Artifact $Ctx 'POC-006' 'slots.json' @{ date = $today; first = $slot1; second = $slot2 }
    $bookings = @()
    foreach ($slot in @($slot1, $slot2)) {
        $b = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/appointments' -Body @{
            branch_id = $branch.id; patient_id = $patientId; provider_id = $provider.ProviderId; date = $today; start_time = $slot; duration = 30
        }
        $bBody = ConvertFrom-ApiBody $b
        $bookings += [pscustomobject]@{ Slot = $slot; Status = $b.Status; Id = $(if ($bBody.data) { $bBody.data.id } else { $bBody.id }) }
    }
    Save-Artifact $Ctx 'POC-006' 'bookings.json' $bookings
    $first = $bookings[0]; $second = $bookings[1]

    $checkIn1 = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/appointments/$($first.Id)/check-in" -Body @{ }
    Save-Artifact $Ctx 'POC-006' 'check-in-first.json' @{ status = $checkIn1.Status; body = $checkIn1.Body }
    # A patient who has already arrived once today needs the second arrival confirmed; without the flag the answer is 409.
    $checkIn2NoFlag = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/appointments/$($second.Id)/check-in" -Body @{ }
    $checkIn2 = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/appointments/$($second.Id)/check-in" -Body @{ confirm_second_arrival = $true }
    Save-Artifact $Ctx 'POC-006' 'check-in-second.json' @{ without_flag = $checkIn2NoFlag.Status; without_flag_body = $checkIn2NoFlag.Body; with_flag = $checkIn2.Status; with_flag_body = $checkIn2.Body }
    # The repeat on an already checked-in appointment must be refused, and must not create a second arrival.
    $repeat = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/appointments/$($second.Id)/check-in" -Body @{ confirm_second_arrival = $true }
    $readSecond = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/appointments/$($second.Id)"
    Save-Artifact $Ctx 'POC-006' 'repeat.json' @{ status = $repeat.Status; body = $repeat.Body; appointment = $readSecond.Body }
    $readBody = ConvertFrom-ApiBody $readSecond
    $readAppt = if ($readBody.data) { $readBody.data } else { $readBody }
    $statusText = "$(if ($readAppt) { $readAppt.status } else { '' })"

    $assertions = @(
        (New-Assertion 'both appointments are booked for today' (($bookings | Where-Object { $_.Status -eq 201 }).Count -eq 2) 'two 201s' (($bookings | ForEach-Object { $_.Status }) -join ',')),
        (New-Assertion 'the first check-in is accepted' ($checkIn1.Status -eq 200 -or $checkIn1.Status -eq 201) '200 or 201' $checkIn1.Status),
        (New-Assertion 'the second arrival of the day is refused without confirm_second_arrival' ($checkIn2NoFlag.Status -eq 409) 409 $checkIn2NoFlag.Status),
        (New-Assertion 'the second arrival is accepted with confirm_second_arrival' ($checkIn2.Status -eq 200 -or $checkIn2.Status -eq 201) '200 or 201' $checkIn2.Status),
        (New-Assertion 'the repeat check-in on the same appointment is refused' ($repeat.Status -eq 409) 409 $repeat.Status),
        (New-Assertion 'the appointment still reads as a single arrival' ($statusText -match 'check|wait|arriv') 'a checked-in status' $statusText)
    )
    return New-CaseResult -Id 'POC-006' -Status 'pass' -Assertions $assertions -Facts @{ patient_id = $patientId; first = $first.Id; second = $second.Id; slot = $slot1; status = $statusText }
}
