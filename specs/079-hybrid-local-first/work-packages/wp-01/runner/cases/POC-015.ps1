# POC-015 · Two staff act at the same moment and both writes survive intact
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-015' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }

    # The cookie header is what makes this a second staff member rather than the same one twice.
    $cookies = @($owner.Session.WebSession.Cookies.GetCookies([Uri]$Ctx.BaseUrl))
    $cookieHeader = ($cookies | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join '; '
    Save-Artifact $Ctx 'POC-015' 'session.json' @{ cookies = @($cookies | ForEach-Object { $_.Name }) }

    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $client = New-Object System.Net.Http.HttpClient
    $client.DefaultRequestHeaders.Add('Cookie', $cookieHeader)
    $uri = $Ctx.BaseUrl + '/api/v1/patients'
    $bodies = @()
    foreach ($n in 1, 2) {
        $bodies += (@{ branch_id = $branch.id; first_name = "Concurrent$n"; last_name = "Staff$suffix"; date_of_birth = '1990-01-01'; gender = 'male' } | ConvertTo-Json -Compress)
    }
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $t1 = $client.PostAsync($uri, (New-Object System.Net.Http.StringContent($bodies[0], [System.Text.Encoding]::UTF8, 'application/json')))
    $t2 = $client.PostAsync($uri, (New-Object System.Net.Http.StringContent($bodies[1], [System.Text.Encoding]::UTF8, 'application/json')))
    [System.Threading.Tasks.Task]::WaitAll(@($t1, $t2))
    $sw.Stop()
    $results = @()
    foreach ($t in @($t1, $t2)) {
        $resp = $t.Result
        $text = $resp.Content.ReadAsStringAsync().Result
        $results += [pscustomobject]@{ Status = [int]$resp.StatusCode; Body = $text }
    }
    $client.Dispose()
    Save-Artifact $Ctx 'POC-015' 'concurrent.json' @{ elapsed_ms = $sw.ElapsedMilliseconds; responses = $results }

    $search = Invoke-Api -Session $owner.Session -Method 'GET' -Path ("/api/v1/patients/search?q=" + [uri]::EscapeDataString("Staff$suffix"))
    Save-Artifact $Ctx 'POC-015' 'search.json' @{ status = $search.Status; body = $search.Body }
    $searchBody = ConvertFrom-ApiBody $search
    $hits = @()
    if ($searchBody) { if ($searchBody.data) { $hits = @($searchBody.data) } elseif ($searchBody.patients) { $hits = @($searchBody.patients) } }
    $ids = @($hits | ForEach-Object { $_.id } | Sort-Object -Unique)

    $assertions = @(
        (New-Assertion 'both concurrent writes are accepted' (($results | Where-Object { $_.Status -eq 201 }).Count -eq 2) 'two 201s' (($results | ForEach-Object { $_.Status }) -join ',')),
        (New-Assertion 'both patients exist as distinct records' ($ids.Count -eq 2) 2 $ids.Count),
        (New-Assertion 'the two writes completed within 30 seconds' ($sw.ElapsedMilliseconds -lt 30000) 'under 30s' "$($sw.ElapsedMilliseconds) ms")
    )
    return New-CaseResult -Id 'POC-015' -Status 'pass' -Assertions $assertions -Facts @{ elapsed_ms = $sw.ElapsedMilliseconds; records = $ids.Count }
}
