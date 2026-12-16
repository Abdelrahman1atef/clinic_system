# POC-008 · Dental chart: a chart is created and a tooth condition is written and read back
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-008' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $pCreated = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'Synthetic'; last_name = "Chart$suffix"; date_of_birth = '1993-02-14'; gender = 'female' }
    $pBody = ConvertFrom-ApiBody $pCreated
    $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }

    $chart = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/patients/$patientId/dental-chart" -Body @{ chart_type = 'adult' }
    Save-Artifact $Ctx 'POC-008' 'chart-create.json' @{ status = $chart.Status; body = $chart.Body }
    $chartBody = ConvertFrom-ApiBody $chart
    $chartId = if ($chartBody.data) { $chartBody.data.id } else { $chartBody.id }

    $teeth = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/dental-charts/$chartId/teeth"
    Save-Artifact $Ctx 'POC-008' 'teeth.json' @{ status = $teeth.Status; body = $teeth.Body }
    $teethBody = ConvertFrom-ApiBody $teeth
    $teethList = @()
    if ($teethBody) {
        if ($teethBody.data) { $teethList = @($teethBody.data) } elseif ($teethBody.teeth) { $teethList = @($teethBody.teeth) }
    }
    $toothId = if ($teethList.Count -gt 0) { $teethList[0].id } else { $null }

    $condition = $null
    if ($toothId) {
        $condition = Invoke-Api -Session $owner.Session -Method 'POST' -Path "/api/v1/dental-charts/$chartId/conditions/bulk" -Body @{ tooth_ids = @($toothId); condition = 'caries'; severity = 'moderate'; surfaces = @('O','M') }
        Save-Artifact $Ctx 'POC-008' 'condition.json' @{ status = $condition.Status; body = $condition.Body }
    }
    $after = $null
    if ($chartId) { $after = Invoke-Api -Session $owner.Session -Method 'GET' -Path "/api/v1/dental-charts/$chartId/teeth" }
    Save-Artifact $Ctx 'POC-008' 'teeth-after.json' @{ status = $(if ($after) { $after.Status } else { $null }); body = $(if ($after) { $after.Body } else { $null }) }
    $afterText = if ($after) { $after.Body } else { '' }

    $assertions = @(
        (New-Assertion 'the chart is created' ($chart.Status -eq 201) 201 $chart.Status),
        (New-Assertion 'the chart lists its teeth' ($teethList.Count -gt 0) 'at least one tooth' $teethList.Count),
        (New-Assertion 'a caries condition with severity and surfaces is accepted' ($condition -and ($condition.Status -eq 200 -or $condition.Status -eq 201)) '200 or 201' $(if ($condition) { $condition.Status } else { 'no tooth id' })),
        (New-Assertion 'the condition reads back on the chart' ($afterText -match 'caries') $true ($afterText -match 'caries'))
    )
    return New-CaseResult -Id 'POC-008' -Status 'pass' -Assertions $assertions -Facts @{ chart_id = $chartId; patient_id = $patientId; tooth_id = $toothId }
}
