# POC-013 · A document uploads and downloads byte-identical (SHA-256 parity)
function Invoke-Wp01Case {
    param($Ctx)
    $owner = Connect-Owner $Ctx
    if (-not $owner.Ok) { return New-CaseResult -Id 'POC-013' -Status 'fail' -Assertions @((New-Assertion 'owner session' $false 'a session' 'see POC-002 trace')) }
    $branches = Invoke-Api -Session $owner.Session -Method 'GET' -Path '/api/v1/branches'
    $branch = @((ConvertFrom-ApiBody $branches).data) | Select-Object -First 1
    if (-not $branch) { $branch = @((ConvertFrom-ApiBody $branches).branches) | Select-Object -First 1 }
    $suffix = (Get-Random -Minimum 1000 -Maximum 9999)
    $pCreated = Invoke-Api -Session $owner.Session -Method 'POST' -Path '/api/v1/patients' -Body @{ branch_id = $branch.id; first_name = 'Synthetic'; last_name = "Document$suffix"; date_of_birth = '1992-08-08'; gender = 'male' }
    $pBody = ConvertFrom-ApiBody $pCreated
    $patientId = if ($pBody.data) { $pBody.data.id } else { $pBody.id }

    # The file is generated here so its bytes are known: a small PDF-shaped blob with a run-unique tail.
    $filePath = Join-Path (Join-Path $Ctx.CasesDir 'POC-013') 'upload.bin'
    $payload = New-Object System.Collections.Generic.List[byte]
    $header = [System.Text.Encoding]::ASCII.GetBytes("%PDF-1.4`n% wp01 proof document`n")
    $payload.AddRange($header)
    $payload.AddRange([System.Text.Encoding]::ASCII.GetBytes("run=$($Ctx.RunId) suffix=$suffix`n"))
    for ($i = 0; $i -lt 4096; $i++) { $payload.Add([byte](Get-Random -Minimum 0 -Maximum 255)) }
    $payload.AddRange([System.Text.Encoding]::ASCII.GetBytes("%%EOF"))
    $bytes = $payload.ToArray()
    [System.IO.File]::WriteAllBytes($filePath, $bytes)
    $sourceHash = (Get-FileHash -Path $filePath -Algorithm SHA256).Hash.ToLower()
    Save-Artifact $Ctx 'POC-013' 'source.json' @{ path = $filePath; bytes = $bytes.Length; sha256 = $sourceHash }

    $boundary = [guid]::NewGuid().ToString()
    $ms = New-Object System.IO.MemoryStream
    $enc = [System.Text.Encoding]::UTF8
    $fields = @{ patient_id = $patientId; category = 'lab_report'; title = "Proof document $suffix" }
    foreach ($k in $fields.Keys) {
        $part = "--$boundary`r`nContent-Disposition: form-data; name=`"$k`"`r`n`r`n$($fields[$k])`r`n"
        $b = $enc.GetBytes($part); $ms.Write($b, 0, $b.Length)
    }
    $fileHead = "--$boundary`r`nContent-Disposition: form-data; name=`"file`"; filename=`"proof.bin`"`r`nContent-Type: application/octet-stream`r`n`r`n"
    $hb = $enc.GetBytes($fileHead); $ms.Write($hb, 0, $hb.Length)
    $ms.Write($bytes, 0, $bytes.Length)
    $tail = $enc.GetBytes("`r`n--$boundary--`r`n"); $ms.Write($tail, 0, $tail.Length)

    $upload = $null
    try {
        $upload = Invoke-WebRequest -Uri ($Ctx.BaseUrl + '/api/v1/documents/upload') -Method 'POST' -Body $ms.ToArray() `
            -ContentType "multipart/form-data; boundary=$boundary" -WebSession $owner.Session.WebSession -UseBasicParsing -TimeoutSec 120
    } catch {
        $status = 0; $body = ''
        if ($_.Exception.Response -ne $null) {
            $status = [int]$_.Exception.Response.StatusCode
            try { $reader = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream()); $body = $reader.ReadToEnd(); $reader.Close() } catch { }
        }
        Save-Artifact $Ctx 'POC-013' 'upload-error.json' @{ status = $status; body = $body; error = $_.Exception.Message }
        return New-CaseResult -Id 'POC-013' -Status 'fail' -Assertions @(
            (New-Assertion 'the document uploads' $false '2xx' "$status - see artifacts\upload-error.json")
        )
    }
    Save-Artifact $Ctx 'POC-013' 'upload.json' @{ status = [int]$upload.StatusCode; body = $upload.Content }
    $uploadBody = $null
    try { $uploadBody = $upload.Content | ConvertFrom-Json } catch { }
    $documentId = $null
    if ($uploadBody) { if ($uploadBody.data) { $documentId = $uploadBody.data.id } else { $documentId = $uploadBody.id } }

    # The download is fetched as raw bytes: a string-decoding client would corrupt the comparison it is meant to make.
    $cookieHeader = (@($owner.Session.WebSession.Cookies.GetCookies([Uri]$Ctx.BaseUrl)) | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join '; '
    $dl = New-Object System.Net.Http.HttpClient
    $dl.DefaultRequestHeaders.Add('Cookie', $cookieHeader)
    $dlResponse = $dl.GetAsync($Ctx.BaseUrl + "/api/v1/documents/$documentId/download").Result
    $downloaded = $dlResponse.Content.ReadAsByteArrayAsync().Result
    $dl.Dispose()
    $downPath = Join-Path (Join-Path $Ctx.CasesDir 'POC-013') 'download.bin'
    [System.IO.File]::WriteAllBytes($downPath, [byte[]]$downloaded)
    $downHash = (Get-FileHash -Path $downPath -Algorithm SHA256).Hash.ToLower()
    Save-Artifact $Ctx 'POC-013' 'download.json' @{ status = [int]$dlResponse.StatusCode; bytes = $downloaded.Length; sha256 = $downHash }

    $assertions = @(
        (New-Assertion 'the document uploads' ([int]$upload.StatusCode -eq 201 -or [int]$upload.StatusCode -eq 200) '200 or 201' ([int]$upload.StatusCode)),
        (New-Assertion 'the upload returns a document id' ($null -ne $documentId) 'an id' $documentId),
        (New-Assertion 'the download answers 200' ([int]$dlResponse.StatusCode -eq 200) 200 ([int]$dlResponse.StatusCode)),
        (New-Assertion 'the downloaded bytes hash to the uploaded bytes' ($downHash -eq $sourceHash) $sourceHash $downHash)
    )
    return New-CaseResult -Id 'POC-013' -Status 'pass' -Assertions $assertions -Facts @{ document_id = $documentId; patient_id = $patientId; sha256 = $sourceHash; bytes = $bytes.Length }
}
