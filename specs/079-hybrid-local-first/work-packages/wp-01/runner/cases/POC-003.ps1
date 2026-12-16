# POC-003 · Two independent staff sessions, and one logout does not end the other
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-003' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }

    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $roles = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/roles'
    Save-Artifact $Ctx 'POC-003' 'branches.json' @{ status = $branches.Status; body = $branches.Body }
    Save-Artifact $Ctx 'POC-003' 'roles.json' @{ status = $roles.Status; body = $roles.Body }
    $branchList = @((ConvertFrom-ApiBody $branches).data)
    if ($branchList.Count -eq 0) { $branchList = @((ConvertFrom-ApiBody $branches).branches) }
    $roleList = @((ConvertFrom-ApiBody $roles).data)
    if ($roleList.Count -eq 0) { $roleList = @((ConvertFrom-ApiBody $roles).roles) }
    $branch = $branchList | Select-Object -First 1
    $staffRole = $roleList | Where-Object { $_.slug -ne 'owner' } | Select-Object -First 1

    $staffEmail = 'staff1@proof.local'
    $staffPassword = 'Pr00f-Staff-' + (New-Secret 6)
    $created = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/users' -Body @{
        branch_id = $branch.id; role_ids = @($staffRole.id); email = $staffEmail; password = $staffPassword
        first_name = 'Synthetic'; last_name = 'Staff'
    }
    Save-Artifact $Ctx 'POC-003' 'staff-create.json' @{ status = $created.Status; body = $created.Body }

    $staff = Connect-User -Ctx $Ctx -Email $staffEmail -Password $staffPassword -SecretPath (Join-Path $Ctx.DataDir 'secrets\staff-totp')
    Save-Artifact $Ctx 'POC-003' 'staff-sign-in.json' $staff.Trace
    if (-not $staff.Ok) {
        return New-CaseResult -Id 'POC-003' -Status 'fail' -Assertions @(
            (New-Assertion 'a second staff user can be created' ($created.Status -eq 201) 201 $created.Status),
            (New-Assertion 'the staff user signs in' $false 'a session' 'see artifacts\staff-sign-in.json')
        )
    }

    $ownerBefore = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/auth/status'
    $staffBefore = Invoke-Api -Session $staff.Session -Method 'GET' -Path '/api/v1/auth/status'
    $logout = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/auth/logout' -Body @{ all = $false }
    $ownerAfter = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/auth/status'
    $staffAfter = Invoke-Api -Session $staff.Session -Method 'GET' -Path '/api/v1/auth/status'
    Save-Artifact $Ctx 'POC-003' 'sessions.json' @{
        owner_before = $ownerBefore.Status; staff_before = $staffBefore.Status; logout = $logout.Status
        owner_after = $ownerAfter.Status; staff_after = $staffAfter.Status
    }

    $assertions = @(
        (New-Assertion 'the staff user is created' ($created.Status -eq 201) 201 $created.Status),
        (New-Assertion 'both sessions are authenticated before logout' ($ownerBefore.Status -eq 200 -and $staffBefore.Status -eq 200) '200 and 200' "$($ownerBefore.Status) and $($staffBefore.Status)"),
        (New-Assertion 'the owner logout is accepted' ($logout.Status -eq 200 -or $logout.Status -eq 204) '200 or 204' $logout.Status),
        (New-Assertion 'the owner session is over' ($ownerAfter.Status -ne 200) 'not 200' $ownerAfter.Status),
        (New-Assertion 'the staff session is untouched' ($staffAfter.Status -eq 200) 200 $staffAfter.Status)
    )
    return New-CaseResult -Id 'POC-003' -Status 'pass' -Assertions $assertions -Facts @{ staff_email = $staffEmail; branch_id = $branch.id; role = $staffRole.slug }
}
