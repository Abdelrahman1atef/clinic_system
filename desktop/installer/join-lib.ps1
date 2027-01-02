#Requires -Version 5.1
<#
.SYNOPSIS
  The three decisions the joining machine makes, as functions.

.DESCRIPTION
  T029 (079 WP-06), the pairing half. `join-host.ps1` is the entry point a person runs; this is the part that has to be right, and it is here rather
  than inline so that `test-join-host.ps1` can run it without a network, a certificate or an installation.

  The decision that carries the trust argument is `Test-FingerprintMatch`: the pairing code names the fingerprint of the root the host will serve,
  the joining machine reads the root it is actually served, and a mismatch refuses the join. Everything else here is shape and plumbing.
#>

<#
  What an address may be. The same rules the build applies to the address it compiles in (`scripts/address.mjs`), because a recorded address must
  not be a shape a build would have refused: https, an origin, no path, no credentials, no trailing slash.
#>
function Test-JoinAddress {
  param([string]$Address)
  if ([string]::IsNullOrWhiteSpace($Address)) { return @{ Ok = $false; Problem = 'missing'; Address = '' } }
  $trimmed = $Address.Trim().TrimEnd('/')
  if ($trimmed -notmatch '^https://[^/\s@]+$') { return @{ Ok = $false; Problem = 'not-an-https-origin'; Address = $trimmed } }
  return @{ Ok = $true; Problem = ''; Address = $trimmed }
}

<#
  The fingerprint as the host writes it: Node's `X509Certificate.fingerprint256` is upper-case hex pairs separated by colons, which is also what
  `openssl x509 -fingerprint -sha256` prints - so a person can read the two values side by side on the two machines when they want to.
#>
function Get-Fingerprint256 {
  param([byte[]]$Der)
  if ($null -eq $Der -or $Der.Length -eq 0) { throw 'Get-Fingerprint256 needs the certificate''s DER bytes' }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { $hash = $sha.ComputeHash($Der) } finally { $sha.Dispose() }
  return (($hash | ForEach-Object { $_.ToString('X2') }) -join ':')
}

<#
  Whether the root served is the root the code named. Colons and case are the two ways one fingerprint is written down; a different value is a
  different certificate, and there is no third outcome - a value that is missing on either side is a refusal, not a pass.
#>
function Test-FingerprintMatch {
  param([string]$Served, [string]$Expected)
  if ([string]::IsNullOrWhiteSpace($Served) -or [string]::IsNullOrWhiteSpace($Expected)) { return $false }
  return (($Served -replace ':', '').ToUpperInvariant() -eq ($Expected -replace ':', '').ToUpperInvariant())
}

<#
  The record the shell reads (`desktop/src/address.js`): the address, the fingerprint it was accepted at, and when.

  Written with the two accounts the rest of `Configuration` is written for - SYSTEM and Administrators, no person - because this file is a trust
  input: whoever can rewrite it chooses which server the one unverified certificate read is pointed at. The permissions are applied by
  `Set-AddressRecordAcl` below, which is what the other installation steps use, and they are read back rather than assumed.
#>
function Write-AddressRecord {
  param([string]$Path, [string]$Address, [string]$Fingerprint, [datetime]$JoinedAt = (Get-Date))
  $directory = Split-Path -Parent $Path
  if (-not (Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
  $record = [ordered]@{ address = $Address; fingerprint = $Fingerprint; joined_at = $JoinedAt.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
  $json = ($record | ConvertTo-Json -Depth 3)
  # UTF-8 without a BOM: `JSON.parse` refuses a BOM, and the shell parses this with `JSON.parse`.
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $json, $utf8)
  return $json
}

function Read-AddressRecord {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  return (Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json)
}

# The three principals, by SID: a clinic's Windows may be Arabic, and `icacls` and `Get-Acl` print group names in the machine's language.
$script:SystemSid = 'S-1-5-18'
$script:AdministratorsSid = 'S-1-5-32-544'
$script:UsersSid = 'S-1-5-32-545'

<#
  The account a rule names, as a SID: a rule written by name and a rule written by SID are the same rule to this file, and a machine whose group
  names are Arabic is not a machine where every rule is unrecognised. An identity that cannot be translated (an orphaned SID from another machine)
  is its own string, so it never matches an account this file is looking for.
#>
function Get-RecordRuleSid {
  param($Rule)
  try { return $Rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value } catch { return [string]$Rule.IdentityReference.Value }
}

<#
  The owner of the file, as a SID, read the way Windows reports it: `Get-Acl` names the owner, and the name is translated rather than guessed at.

  It is not always the account that made the file, which is the other half of the same question and is why `Get-RecordRunningAsSid` exists. On a
  machine where the security policy gives objects created by administrators the **Administrators group** as their owner - the default on a domain
  controller, and the setting on the runner this case first ran on - `Owner` is `BUILTIN\Administrators` while the rule the kernel stamped for the
  creator names the user account itself. Both are the account that ran the join; either may be the one holding write.
#>
function Get-RecordOwnerSid {
  param([string]$Path)
  $owner = (Get-Acl -LiteralPath $Path).Owner
  try { return ([System.Security.Principal.NTAccount]::new($owner)).Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { return $owner }
}

<#
  The account this process runs as, as a SID: the account that ran the join, which is the one that made the record. Read from the token rather than
  from the file, because the file's owner can be the group (see above) and the rule that matters names the account.
#>
function Get-RecordRunningAsSid {
  try { return [Security.Principal.WindowsIdentity]::GetCurrent().User.Value } catch { return '' }
}

<#
  The record's permissions, applied and read back: SYSTEM, Administrators and the account that ran the join may rewrite it, and **Users may read
  it**.

  The second half is the fix for #1244, and it is not a nicety. The join's first version granted only SYSTEM and Administrators - the two accounts the
  rest of `Configuration` is written for - which is right for a file that only services read and wrong for this one: the shell that opens it is the
  desktop app, started by whoever is using the machine, and a standard user is in neither group. Windows answered `EPERM` on a file the person could
  see in Explorer, `src/address.js` refused rather than fall back, and the app died before a window existed. A clinic's workstation is used by
  people who are not administrators, so the record has to be readable by them.

  What this deliberately does not do: grant anything on the tree. Read is granted on the file, and `RX` on the directory itself only when the
  directory does not already let Users reach it - which the inherited rule from `%ProgramData%` normally does.

  **Who may write it**, which is the property the trust argument rests on: SYSTEM, Administrators, and the account that ran the join. That last one
  is not an oversight - a file made by an elevated process carries a full-control rule for the account that made it, so the record names the
  administrator who ran the join by their own SID, and Windows gives an owner `WRITE_DAC` regardless of what the access list says: it can take the
  file back whenever it likes. A check that refused that account would be asserting something the operating system does not enforce, and the
  alternative - removing the creator's rule after the grant - is undone by the next administrator who opens the file's properties.

  It is named twice on purpose, because Windows reports two different things and either can be the one holding write: the **owner** `Get-Acl` names
  (which on some machines is `BUILTIN\Administrators` rather than the account) and the **account this process runs as**, which is the one the
  kernel's creator rule names. Everything else is refused: a principal that is none of those and can rewrite the record is the hole this file exists
  to avoid, and the readback fails on it, printing the whole access list it read so the next reader does not have to guess. What that leaves is the
  property a clinic actually needs: **no standard user can rewrite the record**, because a standard user is in neither group and does not own the
  file.

  Returns the principals it read back, for the join's own line in the result file. Throws when the grant is not what it should be - the join treats
  that as its step 4 failure, because a record the shell cannot read is a workstation that installs and cannot start.
#>
function Set-AddressRecordAcl {
  param([string]$Path, [string]$Directory = '')
  $grant = & icacls $Path /inheritance:r /grant:r ('*' + $script:SystemSid + ':(F)') ('*' + $script:AdministratorsSid + ':(F)') ('*' + $script:UsersSid + ':(R)') 2>&1
  if ($LASTEXITCODE -ne 0) { throw ('icacls could not set the permissions of ' + $Path + ': ' + (($grant | Out-String).Trim())) }

  # The file is reachable only if the folder is: traversal is granted on the directory object itself, never inherited by what is inside it, and only
  # when the folder does not already allow it (it does, through the rule `%ProgramData%` passes down).
  if ($Directory -ne '' -and (Test-Path -LiteralPath $Directory)) {
    $reaches = @((Get-Acl -LiteralPath $Directory).Access | Where-Object { $_.AccessControlType -eq 'Allow' -and (Get-RecordRuleSid $_) -eq $script:UsersSid })
    if ($reaches.Count -eq 0) {
      $reached = & icacls $Directory /grant ('*' + $script:UsersSid + ':(RX)') 2>&1
      if ($LASTEXITCODE -ne 0) { throw ('the folder ' + $Directory + ' does not let Users reach the record, and the grant failed: ' + (($reached | Out-String).Trim())) }
    }
  }

  # Read back as a structure, not as `icacls` text: the path contains the account names, so text is the wrong thing to search for them in.
  $allow = @((Get-Acl -LiteralPath $Path).Access | Where-Object { $_.AccessControlType -eq 'Allow' })
  $rights = @{}
  foreach ($rule in $allow) {
    $sid = Get-RecordRuleSid $rule
    if ($rights.ContainsKey($sid)) { $rights[$sid] = $rights[$sid] -bor $rule.FileSystemRights } else { $rights[$sid] = $rule.FileSystemRights }
  }
  $read = [Security.AccessControl.FileSystemRights]::ReadData
  $write = [Security.AccessControl.FileSystemRights]::WriteData

  foreach ($owner in @($script:SystemSid, $script:AdministratorsSid)) {
    if (-not $rights.ContainsKey($owner)) { throw ('the permissions of ' + $Path + ' do not name ' + $owner + ' after the grant') }
    if (($rights[$owner] -band $write) -eq 0) { throw ('the permissions of ' + $Path + ' let ' + $owner + ' read but not write it') }
  }
  if (-not $rights.ContainsKey($script:UsersSid)) {
    throw ('the permissions of ' + $Path + ' do not let Users read it, and the shell that opens it runs as the person using this machine: it names ' + (($rights.Keys | Sort-Object) -join ', '))
  }
  if (($rights[$script:UsersSid] -band $read) -eq 0) { throw ('the permissions of ' + $Path + ' do not give Users read') }
  # The access list as it was read, for every refusal below: a message that names one SID and not the rest is what made the first run of this case
  # take two attempts to read (#1245).
  $listed = (($rights.Keys | Sort-Object | ForEach-Object { $_ + ':' + [Security.AccessControl.FileSystemRights]$rights[$_] }) -join '; ')
  if (($rights[$script:UsersSid] -band $write) -ne 0) {
    throw ('the permissions of ' + $Path + ' let Users rewrite it, and a standard user is who this record is protected from; the access list it read: ' + $listed)
  }
  # The account that ran the join may write it, for the reason in this function's header - and it is two SIDs, because Windows reports the owner and
  # the creator differently and either can be the one holding write. Named rather than ignored, so any other principal that can write still fails.
  $ownerSid = Get-RecordOwnerSid -Path $Path
  $runningAsSid = Get-RecordRunningAsSid
  foreach ($sid in $rights.Keys) {
    if ($sid -eq $script:SystemSid -or $sid -eq $script:AdministratorsSid -or $sid -eq $ownerSid -or $sid -eq $runningAsSid) { continue }
    if (($rights[$sid] -band $write) -ne 0) {
      throw ('the permissions of ' + $Path + ' let ' + $sid + ' rewrite it, and only SYSTEM, Administrators and the account that ran the join (running as ' + $runningAsSid + ', owner ' + $ownerSid + ') may; the access list it read: ' + $listed)
    }
  }

  return [pscustomobject]@{
    Writers = @('NT AUTHORITY\SYSTEM', 'BUILTIN\Administrators')
    Owner = $ownerSid
    Runner = $runningAsSid
    Readers = @('BUILTIN\Users')
    Principals = @($rights.Keys | Sort-Object)
  }
}

<#
  The host part of an https origin, lowercased: what a hosts file maps and what a certificate has to name. `Test-JoinAddress` has already refused
  anything that is not an origin, so this only has to take the authority apart.
#>
function Get-AddressHost {
  param([string]$Address)
  return ([Uri]$Address).Host.ToLowerInvariant()
}

<#
  The A record in an mDNS response, or `$null` when the response is not one.

  Pure, and separate from the socket below, so the reading of an answer can be proved without a network: `test-join-host.ps1` builds a response byte by
  byte and asks this function what it says. Only the first answer is read, and only an A record with four bytes of address: the query asks for one name
  and one type, so anything else in the packet is not an answer to it.
#>
function Test-MdnsResponse {
  param([byte[]]$Response)
  if ($null -eq $Response -or $Response.Length -lt 12) { return $null }
  # QR must be set: a query is not an answer.
  if (($Response[2] -band 0x80) -eq 0) { return $null }
  $answers = ($Response[6] -shl 8) + $Response[7]
  if ($answers -lt 1) { return $null }
  $offset = 12
  while ($offset -lt $Response.Length -and $Response[$offset] -ne 0) {
    if (($Response[$offset] -band 0xc0) -eq 0xc0) { $offset += 2; break }
    $offset += $Response[$offset] + 1
  }
  if ($offset -lt $Response.Length -and $Response[$offset] -eq 0) { $offset += 1 }
  if ($offset + 10 -gt $Response.Length) { return $null }
  $type = ($Response[$offset] -shl 8) + $Response[$offset + 1]
  $length = ($Response[$offset + 8] -shl 8) + $Response[$offset + 9]
  $start = $offset + 10
  if ($type -ne 1 -or $length -ne 4 -or ($start + 4) -gt $Response.Length) { return $null }
  return ('' + $Response[$start] + '.' + $Response[$start + 1] + '.' + $Response[$start + 2] + '.' + $Response[$start + 3])
}

<#
  Whether the clinic's name answers on this machine's network by itself, and with which address.

  The question is asked over mDNS - the protocol Windows resolves a single-label `.local` name with - and not through the resolver, because the hosts
  file this file exists to stop writing shadows the resolver: a machine that already has the old line would answer its own question and look healthy while
  the network had moved on. A machine with nothing installed answers in milliseconds; a machine on a network that blocks multicast hears nothing, and
  then the line is still the right answer.

  Nothing here throws: a socket that cannot be opened, a network that refuses the send and a silence are the same answer - "it did not resolve" - because
  the caller's next step is the same for all three.
#>
function Test-ClinicNameResolves {
  param([string]$Name, [int]$TimeoutMs = 1500)
  if ([string]::IsNullOrWhiteSpace($Name)) { return $null }
  $client = $null
  try {
    $labels = New-Object System.Collections.Generic.List[byte]
    foreach ($label in $Name.TrimEnd('.').ToLowerInvariant().Split('.')) {
      if ($label.Length -lt 1 -or $label.Length -gt 63) { return $null }
      $labels.Add([byte]$label.Length)
      foreach ($character in $label.ToCharArray()) { $labels.Add([byte][int]$character) }
    }
    $labels.Add(0)
    $query = New-Object System.Collections.Generic.List[byte]
    $query.AddRange([byte[]](0x7a, 0x1c, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0))
    $query.AddRange($labels.ToArray())
    $query.AddRange([byte[]](0, 1, 0, 1))
    $client = New-Object System.Net.Sockets.UdpClient
    $client.Client.ReceiveTimeout = $TimeoutMs
    $endpoint = New-Object System.Net.IPEndPoint([System.Net.IPAddress]::Parse('224.0.0.251'), 5353)
    [void]$client.Send($query.ToArray(), $query.Count, $endpoint)
    $remote = New-Object System.Net.IPEndPoint([System.Net.IPAddress]::Any, 0)
    $answer = $client.Receive([ref]$remote)
    return (Test-MdnsResponse -Response $answer)
  } catch {
    return $null
  } finally {
    if ($null -ne $client) { $client.Close() }
  }
}

<#
  Whether this machine's own resolver answers for the clinic's name - the question the browser, the desktop shell and every other program on this
  machine actually ask.

  This is not the same question as `Test-ClinicNameResolves` above, and the difference is the whole reason the hosts line exists. That one asks the
  network over mDNS from a socket this file owns and answers "the clinic is out there"; this one asks the operating system and answers "this machine
  can reach it". A workstation whose DNS client will not do mDNS - a policy, a Public network profile, a cached negative answer - gets a yes from the
  first and a no from the second, and only the second one decides whether a person can open the clinic.

  `[System.Net.Dns]` is the same getaddrinfo a browser uses: it consults the hosts file and then the resolver. That is why this is asked before the
  line is written - a line already there would answer for itself.

  Nothing here throws. A name that does not resolve and a resolver that refuses are the same answer, because the caller's next step is the same.
#>
function Test-ClinicNameResolvesByOs {
  param([string]$Name)
  if ([string]::IsNullOrWhiteSpace($Name)) { return $null }
  try {
    $addresses = @([System.Net.Dns]::GetHostAddresses($Name.TrimEnd('.')) | ForEach-Object { $_.IPAddressToString })
  } catch {
    return $null
  }
  if ($addresses.Count -eq 0) { return $null }
  return $addresses[0]
}

<#
  Whether this machine is on a network Windows calls Public, as one sentence for the join's output - or `$null` when it is not.

  The clinic opens its address and its name on Domain and Private networks only, so on a Public one the host answers neither: the join would succeed
  against the host's own address, record it, and then leave a workstation that cannot open the clinic. Saying it here is the difference between a
  person who can mark the network Private and a machine that looks broken on Monday.

  `$Profiles` is what `Get-NetConnectionProfile` returns, passed in rather than read here, so the sentence is asserted without a network. The same
  sentence exists in `deploy/windows/native/firewall-rule.ps1` for the host's side of the installation; the two files are staged separately, which is
  why it is written twice rather than shared.
#>
function Get-ClinicPublicNetworkWarning {
  param($Profiles)
  $public = @($Profiles | Where-Object {
      $null -ne $_ -and
      [string]$_.NetworkCategory -eq 'Public' -and
      [string]$_.IPv4Connectivity -ne 'Disconnected'
    })
  if ($public.Count -eq 0) { return $null }
  $aliases = @($public | ForEach-Object { [string]$_.InterfaceAlias } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
  $where = 'this machine'
  if ($aliases.Count -gt 0) { $where = ($aliases -join ', ') }
  return ('this machine is on a Public network profile (' + $where + '). The clinic opens its address and its name on Domain and Private networks only, so it will not answer on this one: mark the network Private, or join this machine to the clinic''s domain')
}

<#
  The same question asked of this machine. Nothing here throws: a machine whose profiles cannot be read is not a machine to stop a join on, and the
  sentence is advice rather than a check.
#>
function Get-ClinicPublicNetworkWarningHere {
  try { return (Get-ClinicPublicNetworkWarning -Profiles @(Get-NetConnectionProfile -ErrorAction Stop)) } catch { return $null }
}

<#
  What this machine has to do for the clinic's name to resolve to the host it joined. A pure decision over three strings and the hosts file's own
  text, so `test-join-host.ps1` runs every case without an administrator, a hosts file or a network.

  The person installing a workstation knows the host's address, not its name. The host names its own address in the exchange, and the certificate
  it serves is issued for that name - so the name has to resolve here, and the one thing that makes it resolve without the technician editing a file
  at a customer site is one line in this machine's hosts file.

  Action:
    none      the address typed already is the clinic's own name - nothing is written (the address path is the fallback, never the default)
    present   the name is already mapped, to the address that was typed - left exactly as it is, whoever wrote it
    conflict  the name is already mapped to a different address - refused: this machine would end up trusting a root it did not reach
    append    nothing maps the name - one line, recorded so the uninstaller removes that line and only that line
    none      this machine's own resolver answers for the name (`-NameResolves`) - nothing is written, because a hosts line would shadow the answer and
              go stale exactly as the last one did. The question is the machine's resolver, not whether the network answers: a workstation whose DNS
              client will not do mDNS can see the clinic on the wire and still not open it, and that machine needs the line.

  A line that already maps the name somewhere else is still a `conflict` even when the name answers by itself: a hosts entry is read before any resolver,
  so a stale line would win over a working mDNS answer and the machine would keep opening the old address.
#>
function Resolve-JoinHosts {
  param([string]$Typed, [string]$Clinic, [string]$HostsText = '', [bool]$NameResolves = $false)
  $typedHost = Get-AddressHost -Address $Typed
  $clinicHost = Get-AddressHost -Address $Clinic
  if ($typedHost -eq $clinicHost) {
    return [pscustomobject]@{ Action = 'none'; Line = ''; Reason = ('the address typed is the clinic''s own name (' + $clinicHost + ')') }
  }
  if ($clinicHost -match '^\d{1,3}(\.\d{1,3}){3}$') {
    return [pscustomobject]@{ Action = 'none'; Line = ''; Reason = ('the host names an address rather than a name (' + $clinicHost + '), so there is no name to map') }
  }
  foreach ($raw in ($HostsText -split "`r?`n")) {
    $line = $raw
    $hash = $line.IndexOf('#')
    if ($hash -ge 0) { $line = $line.Substring(0, $hash) }
    $fields = @($line.Trim() -split '\s+' | Where-Object { $_ -ne '' })
    if ($fields.Count -lt 2) { continue }
    for ($i = 1; $i -lt $fields.Count; $i++) {
      if ($fields[$i].ToLowerInvariant() -ne $clinicHost) { continue }
      if ($fields[0] -eq $typedHost) {
        return [pscustomobject]@{ Action = 'present'; Line = ''; Reason = ($clinicHost + ' is already mapped to ' + $typedHost + ' in the hosts file') }
      }
      return [pscustomobject]@{ Action = 'conflict'; Line = ''; Reason = ($clinicHost + ' is already mapped to ' + $fields[0] + ', and this machine joined the host at ' + $typedHost + '; remove that line and run this again') }
    }
  }
  if ($NameResolves) {
    return [pscustomobject]@{ Action = 'none'; Line = ''; Reason = ($clinicHost + ' is answered by this machine''s own resolver, so nothing is written here') }
  }
  return [pscustomobject]@{ Action = 'append'; Line = ($typedHost + ' ' + $clinicHost); Reason = ('nothing maps ' + $clinicHost + ' on this machine') }
}

<#
  Write that one line, and record it - the exact text, so the uninstaller removes that line and nothing else. The hosts file is appended to, never
  rewritten: every other line in it belongs to something else on this machine.
#>
function Add-JoinHostsLine {
  param([string]$HostsPath, [string]$Line, [string]$RecordPath, [datetime]$At = (Get-Date))
  $stamp = $At.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  $text = $Line + ' # KelanCare workstation join ' + $stamp
  $existing = ''
  if (Test-Path -LiteralPath $HostsPath) { $existing = [System.IO.File]::ReadAllText($HostsPath) }
  $separator = if ($existing -eq '' -or $existing.EndsWith("`n")) { '' } else { "`r`n" }
  [System.IO.File]::AppendAllText($HostsPath, $separator + $text + "`r`n")
  $directory = Split-Path -Parent $RecordPath
  if ($directory -and -not (Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  $record = [ordered]@{ line = $text; hosts_path = $HostsPath; added_at = $stamp }
  [System.IO.File]::WriteAllText($RecordPath, ($record | ConvertTo-Json -Depth 3), $utf8)
  return $text
}

<#
  Remove the line this product wrote, and only that line: the record names it exactly, and a hosts file whose recorded line is no longer there is
  left alone rather than guessed at. Returns what it did, for the uninstaller's log.
#>
function Remove-JoinHostsLine {
  param([string]$RecordPath)
  if (-not (Test-Path -LiteralPath $RecordPath)) { return 'no hosts entry was recorded on this machine' }
  $record = Get-Content -LiteralPath $RecordPath -Raw | ConvertFrom-Json
  $hostsPath = [string]$record.hosts_path
  $line = [string]$record.line
  if (-not (Test-Path -LiteralPath $hostsPath)) {
    Remove-Item -LiteralPath $RecordPath -Force
    return ('the hosts file is already gone: ' + $hostsPath)
  }
  $text = [System.IO.File]::ReadAllText($hostsPath)
  $kept = New-Object System.Collections.Generic.List[string]
  $removed = 0
  foreach ($raw in ($text -split "`r?`n")) {
    if ($raw -eq $line) { $removed = $removed + 1; continue }
    $kept.Add($raw)
  }
  if ($removed -gt 0) { [System.IO.File]::WriteAllText($hostsPath, ($kept -join "`r`n")) }
  Remove-Item -LiteralPath $RecordPath -Force
  return ('removed ' + $removed + ' hosts line(s) from ' + $hostsPath)
}
