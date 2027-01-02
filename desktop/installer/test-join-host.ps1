#Requires -Version 5.1
<#
.SYNOPSIS
  The joining machine's cases: what an address may be, how a fingerprint is written, and when two of them are the same one.

.DESCRIPTION
  T029 (079 WP-06). `join-host.ps1` cannot be run in a lane that has no host to join, so the part that has to be right lives in `join-lib.ps1` and is
  run here: the address rules (the same ones the build applies), the fingerprint's shape and its agreement with the platform's own value, the
  comparison that carries the trust argument, the record the shell reads, and - on Windows, where `icacls` is - the permissions that let the person
  using the machine read that record (#1244).

  What this does not prove, said out loud: that a real host answers the exchange, that a real certificate is served, or that the callback compiles
  on a machine that has never run this product. Those are the Windows job's, and `join-host.ps1` is what it runs.

  Exits 0 when every case holds, 1 otherwise. Needs nothing but a temporary directory.
#>
param(
  [string]$RepoRoot = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path }
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path

$script:failures = 0
function Say { param([string]$Text) Write-Host $Text }
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

. (Join-Path $PSScriptRoot 'join-lib.ps1')

$work = Join-Path ([System.IO.Path]::GetTempPath()) ('join-host-test-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -Force | Out-Null
try {
  # --- the address ---------------------------------------------------------------------------------------------------------------
  foreach ($address in @('https://clinic.local', 'https://smile.kelancare.app', 'https://clinic.local:8443', '  https://clinic.local/  ')) {
    $checked = Test-JoinAddress -Address $address
    Check ('an https origin is accepted: ' + $address) ($checked.Ok -and $checked.Address -notmatch '/$') ('it answered ' + ($checked | ConvertTo-Json -Compress))
  }
  foreach ($case in @(
    @{ Value = ''; Problem = 'missing' },
    @{ Value = 'http://clinic.local'; Problem = 'not-an-https-origin' },
    @{ Value = 'https://clinic.local/app'; Problem = 'not-an-https-origin' },
    @{ Value = 'https://user:pw@clinic.local'; Problem = 'not-an-https-origin' },
    @{ Value = 'clinic.local'; Problem = 'not-an-https-origin' }
  )) {
    $checked = Test-JoinAddress -Address $case.Value
    Check ('refused with its own name: "' + $case.Value + '"') ((-not $checked.Ok) -and ($checked.Problem -eq $case.Problem)) ('it answered ' + ($checked | ConvertTo-Json -Compress))
  }

  # --- the fingerprint -----------------------------------------------------------------------------------------------------------
  # A certificate this test mints for itself, so the expected value comes from the platform rather than from the function under test.
  # `CertificateRequest` rather than `New-SelfSignedCertificate`: the latter exists only on Windows, and these cases are about the fingerprint, not
  # about Windows - so the harness runs wherever PowerShell runs, and the Windows job still runs it as well.
  $rsa = [System.Security.Cryptography.RSA]::Create(2048)
  try {
    $request = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(
      'CN=clinic.local', $rsa, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $der = $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddDays(-1), [DateTimeOffset]::UtcNow.AddDays(1)).GetRawCertData()
  } finally {
    $rsa.Dispose()
  }
  $ours = Get-Fingerprint256 -Der $der
  $platform = ([System.Security.Cryptography.X509Certificates.X509Certificate2]::new($der)).GetCertHashString('SHA256')
  $platformColons = (($platform -split '(.{2})' | Where-Object { $_ -ne '' }) -join ':')
  Check 'the fingerprint is the platform''s own SHA-256, written with colons' ($ours -eq $platformColons) ('ours ' + $ours + ', the platform ' + $platformColons)
  Check 'it is upper-case, colon-separated pairs' (($ours -match '^[0-9A-F]{2}(:[0-9A-F]{2}){31}$')) ('it is ' + $ours)
  Check 'the same value with the colons removed is the same value' (Test-FingerprintMatch -Served $ours -Expected ($ours -replace ':', '')) 'the comparison refuses a value it should accept'
  Check 'and the same value in lower case is the same value' (Test-FingerprintMatch -Served $ours.ToLowerInvariant() -Expected $ours) 'the comparison is case-sensitive'
  Check 'a different certificate is not' (-not (Test-FingerprintMatch -Served $ours -Expected ($ours.Substring(0, $ours.Length - 2) + '00'))) 'a changed byte was accepted'
  Check 'a missing value is a refusal, not a pass' ((-not (Test-FingerprintMatch -Served '' -Expected $ours)) -and (-not (Test-FingerprintMatch -Served $ours -Expected ''))) 'an empty side was accepted'

  # --- the record ----------------------------------------------------------------------------------------------------------------
  $recordPath = Join-Path (Join-Path $work 'KelanCare') 'clinic-address.json'
  Write-AddressRecord -Path $recordPath -Address 'https://host.clinic.local' -Fingerprint 'AA:BB:CC' | Out-Null
  Check 'the record is written where the shell reads it' (Test-Path -LiteralPath $recordPath) $recordPath
  $bytes = [System.IO.File]::ReadAllBytes($recordPath)
  Check 'it carries no BOM, because the shell parses it with JSON.parse' (-not ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)) 'the file starts with a byte order mark'
  $record = Read-AddressRecord -Path $recordPath
  Check 'it holds the address the join accepted' ($record.address -eq 'https://host.clinic.local') ('it holds ' + $record.address)
  Check 'it holds the fingerprint it was accepted at' ($record.fingerprint -eq 'AA:BB:CC') ('it holds ' + $record.fingerprint)
  # The record is written in one fixed format; what it reads back as depends on the reader - `ConvertFrom-Json` turns it into a DateTime on
  # PowerShell 7 and leaves it a string on 5.1 - so the case accepts both shapes of the same fact.
  $joinedIsTheWrittenShape = ($record.joined_at -is [datetime]) -or ($record.joined_at -match '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$')
  Check 'it holds when the machine joined' $joinedIsTheWrittenShape ('it holds ' + $record.joined_at)
  Check 'an absent record reads as none, not as an error' ($null -eq (Read-AddressRecord -Path (Join-Path $work 'nothing.json'))) 'reading a file that is not there threw'

  # --- the record's permissions ------------------------------------------------------------------------------------------------
  # T029 (079 WP-06), #1244. The record is opened by the desktop shell, which runs as the person using the machine and not as an administrator. The
  # join's first version granted read to SYSTEM and Administrators alone - right for a file only services read, wrong for this one - so a workstation
  # installed and then died on launch with `EPERM` on a file its user could see in Explorer. `icacls` is Windows', so this case runs where it exists,
  # and the grant is read back as a structure by SID rather than from `icacls` text, because the path contains the account names.
  if ($null -eq (Get-Command icacls.exe -ErrorAction SilentlyContinue)) {
    Say '  (the permissions case needs icacls.exe, which this machine does not have: it runs in the Windows jobs)'
  } else {
    $aclFile = Join-Path (Join-Path $work 'acl') 'clinic-address.json'
    Write-AddressRecord -Path $aclFile -Address 'https://host.clinic.local' -Fingerprint 'AA:BB:CC' | Out-Null
    $granted = Set-AddressRecordAcl -Path $aclFile -Directory (Split-Path -Parent $aclFile)
    $allow = @((Get-Acl -LiteralPath $aclFile).Access | Where-Object { $_.AccessControlType -eq 'Allow' })
    $sids = @($allow | ForEach-Object { Get-RecordRuleSid $_ } | Sort-Object -Unique)
    # The account that ran the join may write the record - it made the file, and it can take it back whatever the access list says - and Windows
    # reports it in two places: as the owner `Get-Acl` names (which can be `BUILTIN\Administrators` rather than the account) and as the rule the
    # kernel stamps for the creator, which names the account this process runs as. Either may be on the list, and nothing else may be.
    $ownerSid = Get-RecordOwnerSid -Path $aclFile
    $runnerSid = Get-RecordRunningAsSid
    $required = @('S-1-5-18', 'S-1-5-32-544', 'S-1-5-32-545')
    $missing = @($required | Where-Object { $sids -notcontains $_ })
    Check 'the record names SYSTEM, Administrators and Users' ($missing.Count -eq 0) ('it names ' + ($sids -join ', '))
    $allowed = @($required + @($ownerSid, $runnerSid))
    $others = @($sids | Where-Object { $allowed -notcontains $_ })
    Check 'and the only principal beyond those three is the account that ran the join, as the owner or as the creator' ($others.Count -eq 0) ('it also names ' + ($others -join ', ') + ' (running as ' + $runnerSid + ', owner ' + $ownerSid + ')')
    $users = @($allow | Where-Object { (Get-RecordRuleSid $_) -eq 'S-1-5-32-545' })
    $usersRights = [Security.AccessControl.FileSystemRights]0
    foreach ($rule in $users) { $usersRights = $usersRights -bor $rule.FileSystemRights }
    Check 'Users may read it, because the shell that opens it runs as the person using this machine' (($users.Count -ge 1) -and (($usersRights -band [Security.AccessControl.FileSystemRights]::ReadData) -ne 0)) ('Users have ' + [Security.AccessControl.FileSystemRights]$usersRights)
    Check 'and Users may not rewrite it: a standard user is who this record is protected from' (($usersRights -band [Security.AccessControl.FileSystemRights]::WriteData) -eq 0) ('Users have ' + [Security.AccessControl.FileSystemRights]$usersRights)
    Check 'the record inherits nothing, so no other rule arrives later' ((Get-Acl -LiteralPath $aclFile).AreAccessRulesProtected) 'the record still inherits its folder'
    Check 'the grant says what it wrote, for the join''s own line in the result file' (($granted.Writers.Count -eq 2) -and ($granted.Readers -contains 'BUILTIN\Users') -and ($granted.Owner -eq $ownerSid) -and ($granted.Runner -eq $runnerSid)) ('it reported ' + ($granted | ConvertTo-Json -Compress))

    # The assertion doing the real work: a principal that is neither SYSTEM, nor Administrators, nor the owner, and can rewrite the record, has to fail
    # the readback. Granted by hand and then asked again, because the check is what is under test here - a grant that quietly widened would be the hole
    # this file exists to avoid, and a check nobody has seen fail is not a check.
    $null = & icacls $aclFile /grant '*S-1-1-0:(M)' 2>&1
    $refused = $false
    $said = ''
    try { Set-AddressRecordAcl -Path $aclFile -Directory (Split-Path -Parent $aclFile) | Out-Null } catch { $refused = $true; $said = $_.Exception.Message }
    Check 'a fourth principal that can rewrite the record fails the readback' ($refused -and ($said -match 'S-1-1-0')) ('it ' + $(if ($refused) { 'threw: ' + $said } else { 'returned without throwing' }))
  }
  # --- the name, asked the way this machine asks it ---------------------------------------------------------------
  # Two questions that look alike: the network answering for the clinic, and this machine being able to reach it. Only the second decides whether a
  # hosts line is written, because only the second is what a person's browser does. A workstation whose resolver will not do mDNS is a machine that
  # joins and then cannot open the clinic, which is the gap this pair of cases exists for.
  $osKnown = Test-ClinicNameResolvesByOs -Name 'localhost'
  Check 'the operating system answers for a name it knows' ($null -ne $osKnown) ('it answered ' + [string]$osKnown)
  $osMissing = Test-ClinicNameResolvesByOs -Name 'kelancare-no-such-clinic.invalid'
  Check 'a name that cannot resolve comes back as no answer' ($null -eq $osMissing) ('it answered ' + [string]$osMissing)
  Check 'an empty name is no answer rather than an error' ($null -eq (Test-ClinicNameResolvesByOs -Name '')) 'it answered something'
  # The decision on its own: a machine whose resolver stays silent gets the line, and the reason names the machine rather than the network.
  $wireOnly = Resolve-JoinHosts -Typed 'https://192.168.1.50' -Clinic 'https://clinic.local' -HostsText '' -NameResolves $false
  Check 'a machine whose resolver stays silent gets the line' (($wireOnly.Action -eq 'append') -and ($wireOnly.Line -eq '192.168.1.50 clinic.local')) ('it answered ' + ($wireOnly | ConvertTo-Json -Compress))
  # And the source, because the case above would pass even if the join fed this decision the wire's answer: the join asks both questions and decides
  # on the second.
  $joinSource = [System.IO.File]::ReadAllText((Join-Path $PSScriptRoot 'join-host.ps1'))
  Check 'the join decides on the operating system answer' ($joinSource -match '\$byItself = Test-ClinicNameResolvesByOs -Name \$clinicHost' -and $joinSource -match '-NameResolves \(\$null -ne \$byItself\)') 'join-host.ps1 no longer feeds the decision from the resolver'
  Check 'the wire answer is still asked, and only reported' ($joinSource -match '\$onTheWire = Test-ClinicNameResolves -Name \$clinicHost' -and $joinSource -notmatch '-NameResolves \(\$null -ne \$onTheWire\)') 'join-host.ps1 decides on the wire answer'

  # --- a clinic that moved, and the repair that follows it ---------------------------------------------------------
  # The repair exists because the record and the hosts line are copies of an address DHCP can move. Its trust argument is the pairing code's: the
  # record carries the root's fingerprint, so the repair refuses to write anything unless the place the name answers now serves that same root.
  . (Join-Path $PSScriptRoot 'repair-address.ps1')
  $trusted = 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99'
  $stranger = '11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00'
  $moved = Get-AddressRepairDecision -RecordedHost 'clinic.local' -LineAddress '192.168.1.50' -OnTheWire '192.168.1.99' -ExpectedFingerprint $trusted -ServedFingerprint $trusted
  Check 'a clinic that moved is repaired to where it answers' (($moved.Action -eq 'moved') -and ($moved.From -eq '192.168.1.50') -and ($moved.To -eq '192.168.1.99')) ('it answered ' + ($moved | ConvertTo-Json -Compress))
  # The case the whole thing exists for: a name that answers is not the same thing as the clinic. Another machine on the network can answer for the
  # name with a certificate of its own, and writing that address would hand a stranger the session.
  $refused = Get-AddressRepairDecision -RecordedHost 'clinic.local' -LineAddress '192.168.1.50' -OnTheWire '192.168.1.99' -ExpectedFingerprint $trusted -ServedFingerprint $stranger
  Check 'a name that answers with another root is refused, and says which two roots' (($refused.Action -eq 'refused') -and ($refused.Reason -match '192\.168\.1\.99') -and ($refused.Reason -match [regex]::Escape($stranger))) ('it answered ' + ($refused | ConvertTo-Json -Compress))
  $samePlace = Get-AddressRepairDecision -RecordedHost 'clinic.local' -LineAddress '192.168.1.99' -OnTheWire '192.168.1.99' -ExpectedFingerprint $trusted -ServedFingerprint $trusted
  Check 'a machine that already points where the clinic answers is left alone' ($samePlace.Action -eq 'none') ('it answered ' + ($samePlace | ConvertTo-Json -Compress))
  $silent = Get-AddressRepairDecision -RecordedHost 'clinic.local' -LineAddress '192.168.1.50' -OnTheWire '' -ExpectedFingerprint $trusted -ServedFingerprint ''
  Check 'nothing answering on the network is nothing to repair' ($silent.Action -eq 'none') ('it answered ' + ($silent | ConvertTo-Json -Compress))
  # A record that names the clinic by address has no name in it to ask the network about, and the repair says so rather than pretending. The wire
  # answer is handed in here on purpose: the point is that it is never consulted for such a record, because the question the repair can ask - an mDNS
  # query for the clinic's name - is a query for a name whose labels are 192, 168, 1, 50, and nothing can answer that.
  $byAddress = Get-AddressRepairDecision -RecordedHost '192.168.1.50' -LineAddress '' -OnTheWire '192.168.1.99' -ExpectedFingerprint $trusted -ServedFingerprint $trusted
  Check 'a record that names an address cannot be repaired, and says a person has to re-join' (($byAddress.Action -eq 'cannot') -and ($byAddress.Reason -match 'join the clinic by name')) ('it answered ' + ($byAddress | ConvertTo-Json -Compress))
  # The branch that rewrote the record is gone, and this is what keeps it gone: a record that names an address has no name to ask the network about,
  # so a branch that rewrites the record is one nothing can reach. Read as source because the alternative is a test that writes to a real record.
  $repairSource = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'repair-address.ps1') -Raw
  Check 'the repair rewrites the hosts line and nothing else' (-not $repairSource.Contains('Write-AddressRecord')) 'the script still rewrites the record, which an address-named record cannot reach'
  # And a record with no fingerprint to check against refuses rather than guessing: an older record that named no root is not a licence to trust one.
  $noRoot = Get-AddressRepairDecision -RecordedHost 'clinic.local' -LineAddress '192.168.1.50' -OnTheWire '192.168.1.99' -ExpectedFingerprint '' -ServedFingerprint $trusted
  Check 'a record with no root to check against is refused' ($noRoot.Action -eq 'refused') ('it answered ' + ($noRoot | ConvertTo-Json -Compress))

  # --- the network profile the clinic does not answer on ---------------------------------------------------------
  # The clinic opens its address and its name on Domain and Private networks only. A workstation joined on a Public one is a machine that succeeds
  # here and cannot open the clinic afterwards, so the join says so in one line; these cases hold the sentence, and hold it to being quiet when it
  # has nothing to say.
  $publicProfiles = @(
    [pscustomobject]@{ InterfaceAlias = 'Ethernet'; NetworkCategory = 'Public'; IPv4Connectivity = 'Internet' },
    [pscustomobject]@{ InterfaceAlias = 'vEthernet (WSL)'; NetworkCategory = 'Private'; IPv4Connectivity = 'LocalNetwork' }
  )
  $profileWarning = Get-ClinicPublicNetworkWarning -Profiles $publicProfiles
  Check 'a Public network is named, and only the Public one' (($null -ne $profileWarning) -and ($profileWarning -match 'Ethernet') -and ($profileWarning -notmatch 'vEthernet')) ('it answered ' + [string]$profileWarning)
  Check 'the warning says what the person can do about it' (($null -ne $profileWarning) -and ($profileWarning -match 'Private') -and ($profileWarning -match 'domain')) ('it answered ' + [string]$profileWarning)
  $privateOnly = @([pscustomobject]@{ InterfaceAlias = 'Ethernet'; NetworkCategory = 'Private'; IPv4Connectivity = 'Internet' })
  Check 'a Private network is not warned about' ($null -eq (Get-ClinicPublicNetworkWarning -Profiles $privateOnly)) 'it warned anyway'
  $disconnected = @([pscustomobject]@{ InterfaceAlias = 'Wi-Fi'; NetworkCategory = 'Public'; IPv4Connectivity = 'Disconnected' })
  Check 'a disconnected adapter is not warned about' ($null -eq (Get-ClinicPublicNetworkWarning -Profiles $disconnected)) 'it warned anyway'
  Check 'no profiles at all is not a warning' ($null -eq (Get-ClinicPublicNetworkWarning -Profiles @())) 'it warned anyway'

  # --- the hosts decision, and the line it writes ---------------------------------------------------------------
  $none = Resolve-JoinHosts -Typed 'https://clinic.local' -Clinic 'https://clinic.local' -HostsText ''
  Check 'a typed name needs no hosts entry' ($none.Action -eq 'none') ('it answered ' + $none.Action)
  $append = Resolve-JoinHosts -Typed 'https://192.168.1.50' -Clinic 'https://clinic.local' -HostsText "127.0.0.1 localhost`r`n"
  Check 'a typed address appends one line' ($append.Action -eq 'append' -and $append.Line -eq '192.168.1.50 clinic.local') ('it answered ' + ($append | ConvertTo-Json -Compress))
  $present = Resolve-JoinHosts -Typed 'https://192.168.1.50' -Clinic 'https://clinic.local' -HostsText "192.168.1.50 clinic.local # written by something else`r`n"
  Check 'a mapping that already points there is left alone' ($present.Action -eq 'present') ('it answered ' + $present.Action)
  $conflict = Resolve-JoinHosts -Typed 'https://192.168.1.50' -Clinic 'https://clinic.local' -HostsText "192.168.1.99 clinic.local`r`n"
  Check 'a mapping that points elsewhere is refused, not overwritten' ($conflict.Action -eq 'conflict' -and $conflict.Reason -match '192\.168\.1\.99') ('it answered ' + ($conflict | ConvertTo-Json -Compress))
  $commented = Resolve-JoinHosts -Typed 'https://192.168.1.50' -Clinic 'https://clinic.local' -HostsText "# 192.168.1.50 clinic.local`r`n"
  Check 'a commented-out line does not count as a mapping' ($commented.Action -eq 'append') ('it answered ' + $commented.Action)
  $caseFolded = Resolve-JoinHosts -Typed 'https://192.168.1.50' -Clinic 'https://CLINIC.local' -HostsText ''
  Check 'the name is compared without regard to case' ($caseFolded.Action -eq 'append') ('it answered ' + $caseFolded.Action)

  # The clinic's name answering by itself: the machine writes nothing, and a line that points elsewhere is still refused because a hosts entry is read
  # before any resolver and would win over a working answer.
  $byItself = Resolve-JoinHosts -Typed 'https://192.168.1.50' -Clinic 'https://clinic.local' -HostsText '' -NameResolves $true
  Check 'nothing is written when the name answers by itself' ($byItself.Action -eq 'none' -and $byItself.Line -eq '') ('it answered ' + ($byItself | ConvertTo-Json -Compress))
  $shadowed = Resolve-JoinHosts -Typed 'https://192.168.1.50' -Clinic 'https://clinic.local' -HostsText "192.168.1.99 clinic.local`r`n" -NameResolves $true
  Check 'a line that points elsewhere is refused even when the name answers by itself' ($shadowed.Action -eq 'conflict') ('it answered ' + ($shadowed | ConvertTo-Json -Compress))
  $stillWrites = Resolve-JoinHosts -Typed 'https://192.168.1.50' -Clinic 'https://clinic.local' -HostsText '' -NameResolves $false
  Check 'the line is still written when the name does not answer' ($stillWrites.Action -eq 'append') ('it answered ' + $stillWrites.Action)

  # Reading an mDNS answer, without a socket: the bytes are built here, so the case is about the reading and not about the network.
  $clinicName = [byte[]](6, 99, 108, 105, 110, 105, 99, 5, 108, 111, 99, 97, 108, 0)
  $answer = New-Object System.Collections.Generic.List[byte]
  $answer.AddRange([byte[]](0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 0))
  $answer.AddRange($clinicName)
  $answer.AddRange([byte[]](0, 1, 0x80, 1, 0, 0, 0, 60, 0, 4, 192, 168, 1, 50))
  Check 'an mDNS answer is read as the address in it' ((Test-MdnsResponse -Response $answer.ToArray()) -eq '192.168.1.50') ('it read "' + (Test-MdnsResponse -Response $answer.ToArray()) + '"')
  $query = New-Object System.Collections.Generic.List[byte]
  $query.AddRange([byte[]](0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0))
  $query.AddRange($clinicName)
  $query.AddRange([byte[]](0, 1, 0, 1))
  Check 'a query is not read as an answer' ($null -eq (Test-MdnsResponse -Response $query.ToArray())) 'a query was read as an answer'
  $emptyAnswer = New-Object System.Collections.Generic.List[byte]
  $emptyAnswer.AddRange([byte[]](0, 0, 0x84, 0, 0, 0, 0, 0, 0, 0, 0, 0))
  Check 'an answer with no records is not read as an address' ($null -eq (Test-MdnsResponse -Response $emptyAnswer.ToArray())) 'an empty answer was read as an address'
  Check 'a truncated answer is not read as an address' ($null -eq (Test-MdnsResponse -Response ([byte[]](0, 0, 0x84, 0)))) 'four bytes were read as an answer'

  $hostsFile = Join-Path $work 'hosts'
  [System.IO.File]::WriteAllText($hostsFile, "127.0.0.1 localhost`r`n10.0.0.5 something-else`r`n")
  $hostsRecord = Join-Path $work 'hosts-entry.json'
  $written = Add-JoinHostsLine -HostsPath $hostsFile -Line $append.Line -RecordPath $hostsRecord -At ([datetime]'2026-12-30T18:00:00Z')
  $afterWrite = [System.IO.File]::ReadAllText($hostsFile)
  Check 'the line is appended, with the record of when it was added' ($afterWrite.Contains($written) -and $written -match '# KelanCare workstation join 2026-12-30T18:00:00Z') ('the file holds ' + $afterWrite)
  Check 'every other line is still there' ($afterWrite.Contains('127.0.0.1 localhost') -and $afterWrite.Contains('10.0.0.5 something-else')) 'a line that was there before was lost'
  Check 'the exact line is recorded for the uninstaller' (((Get-Content -LiteralPath $hostsRecord -Raw | ConvertFrom-Json).line) -eq $written) 'the record does not name the line it wrote'
  $removal = Remove-JoinHostsLine -RecordPath $hostsRecord
  $afterRemoval = [System.IO.File]::ReadAllText($hostsFile)
  Check 'removing takes that line and nothing else' ((-not $afterRemoval.Contains($written)) -and $afterRemoval.Contains('10.0.0.5 something-else')) ('the file holds ' + $afterRemoval)
  Check 'the record goes with it' (-not (Test-Path -LiteralPath $hostsRecord)) 'the record survived the removal'
  Check 'a second removal says so instead of touching the file' ((Remove-JoinHostsLine -RecordPath $hostsRecord) -match 'no hosts entry') 'it did not report that nothing was recorded'

} finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

if ($script:failures -gt 0) {
  Say ''
  Say ('the joining machine: ' + $script:failures + ' case(s) failed')
  exit 1
}
Say ''
Say 'the joining machine: every case holds'
