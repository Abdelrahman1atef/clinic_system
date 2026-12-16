# WP-01 runner · shared helpers
# Windows PowerShell 5.1 compatible. Nothing here contacts a service unless a case asks it to.

$ErrorActionPreference = 'Stop'

# Ports the isolation design refuses outright (wp-01/plan.md): the shared development services live on them.
$script:RefusedPorts = @(5433, 5434, 6379, 6381)

function New-RunId {
    $stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
    $tail = -join ((48..57) + (97..122) | Get-Random -Count 4 | ForEach-Object { [char]$_ })
    return "wp01-$stamp-$tail"
}

function Write-Evidence([string]$Path, $Object) {
    $dir = Split-Path -Parent $Path
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    ($Object | ConvertTo-Json -Depth 12) | Set-Content -Path $Path -Encoding UTF8
}

function Assert-RefusedPort([int]$Port, [string]$What) {
    if ($script:RefusedPorts -contains $Port) {
        throw "Refused port $Port for $What. wp-01/plan.md forbids 5433, 5434, 6379 and 6381 so no shared development service can be touched."
    }
}

function Test-PortFree([int]$Port) {
    # Get-NetTCPConnection is Windows-only; the listener table is available everywhere.
    if (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue) {
        $listening = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
        return ($null -eq $listening)
    }
    $listeners = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    return (-not (@($listeners | Where-Object { $_.Port -eq $Port }).Count -gt 0))
}

function Get-FreePort([int[]]$Candidates, [string]$What) {
    foreach ($p in $Candidates) {
        Assert-RefusedPort -Port $p -What $What
        if (Test-PortFree -Port $p) { return $p }
    }
    throw "No free port for $What in $($Candidates -join ', '). Nothing was started; free a port or pass -Ports to override."
}

function New-Secret([int]$Bytes = 32) {
    $buf = New-Object 'System.Byte[]' $Bytes
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($buf)
    return ([Convert]::ToBase64String($buf)).Replace('+','A').Replace('/','B').Replace('=','')
}

function Get-RepoState([string]$Repo) {
    $sha = (& git -C $Repo rev-parse HEAD).Trim()
    $status = (& git -C $Repo status --porcelain) -join "`n"
    return [ordered]@{
        sha           = $sha
        source_diff   = $status
        clean         = [string]::IsNullOrWhiteSpace($status)
        recorded_at   = (Get-Date).ToUniversalTime().ToString('o')
    }
}

# One HTTP session per synthetic identity: the cookie jar is what makes POC-003 and POC-016 mean anything.
function New-ApiSession([string]$BaseUrl) {
    return [pscustomobject]@{
        BaseUrl   = $BaseUrl
        WebSession = New-Object Microsoft.PowerShell.Commands.WebRequestSession
        Name      = 'anonymous'
    }
}

function Invoke-Api {
    param(
        [Parameter(Mandatory=$true)] $Session,
        [Parameter(Mandatory=$true)] [string]$Method,
        [Parameter(Mandatory=$true)] [string]$Path,
        $Body = $null,
        [hashtable]$Headers = @{},
        [int]$TimeoutSec = 60
    )
    $uri = $Session.BaseUrl + $Path
    $params = @{
        Uri                = $uri
        Method             = $Method
        WebSession         = $Session.WebSession
        UseBasicParsing    = $true
        TimeoutSec         = $TimeoutSec
        Headers            = $Headers
    }
    if ($null -ne $Body) {
        $params['Body'] = ($Body | ConvertTo-Json -Depth 10)
        $params['ContentType'] = 'application/json'
    }
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    try {
        $resp = Invoke-WebRequest @params
        $sw.Stop()
        return [pscustomobject]@{ Status = [int]$resp.StatusCode; Body = $resp.Content; Headers = $resp.Headers; ElapsedMs = $sw.ElapsedMilliseconds; Error = $null }
    } catch {
        $sw.Stop()
        $status = 0
        $content = ''
        if ($_.Exception.Response -ne $null) {
            $status = [int]$_.Exception.Response.StatusCode
            try {
                $stream = $_.Exception.Response.GetResponseStream()
                if ($stream -ne $null) {
                    $reader = New-Object System.IO.StreamReader($stream)
                    $content = $reader.ReadToEnd()
                    $reader.Close()
                }
            } catch { }
        }
        return [pscustomobject]@{ Status = $status; Body = $content; Headers = $null; ElapsedMs = $sw.ElapsedMilliseconds; Error = $_.Exception.Message }
    }
}

function ConvertFrom-ApiBody($Response) {
    if ([string]::IsNullOrWhiteSpace($Response.Body)) { return $null }
    try { return ($Response.Body | ConvertFrom-Json) } catch { return $null }
}

# A case returns a result object; the runner writes it and decides whether to continue.
function New-CaseResult {
    param(
        [Parameter(Mandatory=$true)] [string]$Id,
        [Parameter(Mandatory=$true)] [ValidateSet('pass','partial','fail','inconclusive','not_implemented','skipped')] [string]$Status,
        [array]$Assertions = @(),
        [hashtable]$Facts = @{},
        [array]$Parts = @(),
        [string]$Note = ''
    )
    $failed = @($Assertions | Where-Object { $_.ok -eq $false })
    # partial is the honest status for a case with an automated half and a half that was not run: it is neither a pass
    # nor a failure, and it must never be silently promoted to either.
    if (($Status -eq 'pass' -or $Status -eq 'partial') -and $failed.Count -gt 0) { $Status = 'fail' }
    if ($Status -eq 'pass' -and @($Assertions).Count -eq 0) {
        throw "Case $Id asked for a pass with no assertions. A pass has to rest on something it checked."
    }
    if ($Status -eq 'partial') {
        # A partial is the claim "the automated half passed and the other half was not run". Both halves need evidence,
        # or the status is a way of passing a case without checking anything.
        $passedHere = @($Assertions | Where-Object { $_.ok -eq $true })
        $notRun = @($Parts | Where-Object { $_.status -eq 'not_run' })
        if ($passedHere.Count -eq 0 -or $notRun.Count -eq 0) {
            throw "Case $Id asked for a partial without evidence: a partial needs at least one passing assertion and at least one part marked not_run. Got $($passedHere.Count) passing assertions and $($notRun.Count) not_run parts."
        }
    }
    return [ordered]@{
        case       = $Id
        status     = $Status
        note       = $Note
        parts      = $Parts
        assertions = $Assertions
        facts      = $Facts
        at         = (Get-Date).ToUniversalTime().ToString('o')
    }
}

function New-Assertion([string]$Name, [bool]$Ok, $Expected = $null, $Actual = $null) {
    return [ordered]@{ name = $Name; ok = $Ok; expected = $Expected; actual = $Actual }
}


function Test-PackageParses([string]$Root) {
    # The parser stops at the first error, so a package that has never been parsed can carry several. This parses every
    # .ps1 in the package before anything runs: a variable followed by a colon inside a double-quoted string ("$host:8080")
    # is read as a drive-qualified variable and rejects the whole file before a single line executes.
    $files = @(Get-ChildItem -Path $Root -Recurse -Filter '*.ps1' -File)
    $problems = @()
    foreach ($f in $files) {
        $tokens = $null
        $errors = $null
        [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$tokens, [ref]$errors)
        foreach ($e in @($errors)) {
            $problems += [ordered]@{
                file = $f.FullName.Substring($Root.Length).TrimStart('\', '/')
                line = $e.Extent.StartLineNumber
                column = $e.Extent.StartColumnNumber
                message = $e.Message
            }
        }
    }
    return [pscustomobject]@{ Ok = ($problems.Count -eq 0); Files = $files.Count; Problems = $problems }
}


function Get-RunRoot([string]$Name) {
    # USERPROFILE on Windows, HOME anywhere else: the runner's home for evidence folders, without assuming the platform.
    $base = $env:USERPROFILE
    if ([string]::IsNullOrWhiteSpace($base)) { $base = $env:HOME }
    if ([string]::IsNullOrWhiteSpace($base)) { throw 'Neither USERPROFILE nor HOME is set, so there is nowhere to write evidence.' }
    return (Join-Path $base $Name)
}
