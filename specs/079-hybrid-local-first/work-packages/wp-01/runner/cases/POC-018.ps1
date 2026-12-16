# POC-018 · A client is killed mid-write: the server keeps no partial record and stays healthy
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-018' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $surname = "HalfWritten$suffix"

    $cookieHeader = (@($owner.Session.WebSession.Cookies.GetCookies([Uri]$Ctx.BaseUrl)) | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join '; '
    $body = (@{ branch_id = $branch.id; first_name = 'Abandoned'; last_name = $surname; date_of_birth = '1990-01-01'; gender = 'male' } | ConvertTo-Json -Compress)
    $bodyBytes = [System.Text.Encoding]::UTF8.GetBytes($body)
    $head = "POST /api/v1/patients HTTP/1.1`r`nHost: 127.0.0.1:$($Ctx.Ports.Api)`r`nContent-Type: application/json`r`nContent-Length: $($bodyBytes.Length)`r`nCookie: $cookieHeader`r`nConnection: close`r`n`r`n"
    $headBytes = [System.Text.Encoding]::ASCII.GetBytes($head)

    # A raw socket, a declared Content-Length and half the body: the client is killed in the middle of the write. This is
    # the case's real question - whether the server leaves a partial row, a held transaction or a stranded lock behind.
    $halfSent = 0
    $closed = $false
    $socketError = $null
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $client.Connect('127.0.0.1', [int]$Ctx.Ports.Api)
        $stream = $client.GetStream()
        $stream.Write($headBytes, 0, $headBytes.Length)
        $half = [int]([math]::Floor($bodyBytes.Length / 2))
        $stream.Write($bodyBytes, 0, $half)
        $stream.Flush()
        $halfSent = $half
        Start-Sleep -Milliseconds 400
        $client.Client.LingerState = New-Object System.Net.Sockets.LingerOption($true, 0)
        $client.Close()
        $closed = $true
    } catch {
        $socketError = $_.Exception.Message
    }
    Save-Artifact $Ctx 'POC-018' 'abandoned-request.json' @{
        declared_content_length = $bodyBytes.Length
        bytes_sent             = $halfSent
        closed                 = $closed
        error                  = $socketError
        body_preview           = $body
    }
    Start-Sleep -Seconds 3

    $ready = Invoke-Api -Session (New-ApiSession $Ctx.BaseUrl) -Method 'GET' -Path '/health/ready'
    Save-Artifact $Ctx 'POC-018' 'readiness.json' @{ status = $ready.Status; body = $ready.Body }
    $search = Invoke-Api -Session $owner.Session -Method 'GET' -Path ("/api/v1/patients/search?q=" + [uri]::EscapeDataString($surname))
    Save-Artifact $Ctx 'POC-018' 'search.json' @{ status = $search.Status; body = $search.Body }
    $searchBody = ConvertFrom-ApiBody $search
    $hits = @()
    if ($searchBody) {
        if ($searchBody.data) { $hits = @($searchBody.data) }
        elseif ($searchBody.patients) { $hits = @($searchBody.patients) }
        elseif ($searchBody -is [array]) { $hits = @($searchBody) }
    }

    # And the server still takes a whole write afterwards: an abandoned connection must not cost the clinic a session.
    $after = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'After'; last_name = "Abandon$suffix"; date_of_birth = '1991-02-02'; gender = 'female' }
    Save-Artifact $Ctx 'POC-018' 'after.json' @{ status = $after.Status; body = $after.Body }

    $assertions = @(
        (New-Assertion 'the abandoned request was really half-written and closed' ($closed -and $halfSent -gt 0 -and $halfSent -lt $bodyBytes.Length) 'a truncated body on a closed socket' "sent $halfSent of $($bodyBytes.Length), closed=$closed"),
        (New-Assertion 'the API is still ready afterwards' ($ready.Status -eq 200) 200 $ready.Status),
        (New-Assertion 'the search that looks for the partial record answers 200' ($search.Status -eq 200) 200 $search.Status),
        (New-Assertion 'no partial patient was left behind' ($search.Status -eq 200 -and $hits.Count -eq 0) '0 hits on a 200' "$($hits.Count) hits on status $($search.Status)"),
        (New-Assertion 'the server still accepts a complete write' ($after.Status -eq 201) 201 $after.Status)
    )
    return New-CaseResult -Id 'POC-018' -Status 'pass' -Assertions $assertions -Facts @{ abandoned_surname = $surname; bytes_sent = $halfSent; declared = $bodyBytes.Length }
}
