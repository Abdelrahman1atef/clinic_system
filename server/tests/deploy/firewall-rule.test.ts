import fs from 'fs';
import path from 'path';

/**
 * 079 (T029, G19): the clinic's inbound firewall rule, as files.
 *
 * `deploy/windows/native/firewall-rule.ps1` writes one rule and reads it back; `test-firewall-rule.ps1` drives the read-back through both answers
 * with fixtures. Neither can run here - there is no PowerShell and no firewall in this environment - so this suite holds the properties that make
 * them survivable on a machine, and `.github/workflows/windows-native.yml` runs the installer that calls them.
 */

const ROOT = path.resolve(__dirname, '../../..');
const rule = fs.readFileSync(path.join(ROOT, 'deploy/windows/native/firewall-rule.ps1'), 'utf8');
const cases = fs.readFileSync(path.join(ROOT, 'deploy/windows/native/test-firewall-rule.ps1'), 'utf8');
const nativeStack = fs.readFileSync(path.join(ROOT, 'deploy/windows/native/native-stack.ps1'), 'utf8');
const installer = fs.readFileSync(path.join(ROOT, 'desktop/installer/installer.nsh'), 'utf8');
const workflow = fs.readFileSync(path.join(ROOT, '.github/workflows/windows-native.yml'), 'utf8');
const installerLane = fs.readFileSync(path.join(ROOT, '.github/workflows/windows-installer.yml'), 'utf8');
const packageJson = fs.readFileSync(path.join(ROOT, 'desktop/package.json'), 'utf8');

const at = (haystack: string, needle: string): number => {
  const index = haystack.indexOf(needle);
  expect(index).toBeGreaterThan(-1);
  return index;
};

describe('the clinic firewall rule, as a file', () => {
  it('opens the clinic port on Domain and Private, and never on Public', () => {
    // A clinic machine that joins a cafe's network must not become a clinic that network can reach. The profile is the whole of that decision.
    expect(rule).toContain("Profile = 'Domain,Private'");
    // The word Public is in this file now, and only in the sentence that tells a person their network is on one: a warning about a Public network is
    // not a rule that opens on one, and the assertion is about the rule the file writes rather than about a word appearing in it.
    expect(rule).not.toContain('Domain,Private,Public');
    expect(rule).not.toMatch(/Profile\s*=\s*'[^']*Public/);
    expect(rule).toContain("Direction = 'Inbound'");
    expect(rule).toContain("Action = 'Allow'");
    expect(rule).toContain("Protocol = 'TCP'");
    // The port is an argument, not a constant: the installation passes the one it serves on.
    expect(rule).toContain('LocalPort = $Port');
  });

  it('opens the name lookup on UDP 5353, for the local subnets only (T029, #1160)', () => {
    // A workstation finds the clinic by asking for its name, and that question arrives as inbound UDP 5353 - a port Windows' default inbound policy
    // blocks exactly as it blocks 443. The scope is narrower than the address rule's on purpose: a name lookup answers the clinic's own network, and
    // nothing outside it has a reason to ask.
    expect(rule).toContain("$script:NameRuleName = 'KelanCare clinic name'");
    expect(rule).toContain('$script:NameRulePort = 5353');
    expect(rule).toContain("Protocol = 'UDP'");
    expect(rule).toContain("RemoteAddress = 'LocalSubnet'");
    // One rule per protocol, so the address rule keeps its shape: it is still TCP and still accepts from anywhere.
    expect(rule).toContain("Protocol = 'TCP'");
    // And the record the uninstaller reads names both, because it runs `-Remove` and nothing else.
    expect(rule).toContain('rules = $records');
  });

  it('says so when the machine is on a Public network, instead of leaving an inert rule silent', () => {
    // The rules stay Domain and Private - that decision is unchanged. What changed is the silence: an inert rule and a clinic that does not answer
    // look identical from the other machine, and the person who ran the installation is the only one who can mark the network Private.
    expect(rule).toContain('function Get-ClinicPublicProfileWarning');
    expect(rule).toContain('Get-NetConnectionProfile');
    expect(rule).toContain('$profileWarning = Get-ClinicPublicProfileWarning');
    expect(rule).toContain("Say ('firewall: ' + $profileWarning)");
    // The sentence is built from the profiles handed to it, so it is asserted on a machine with no firewall at all.
    expect(cases).toContain('Get-ClinicPublicProfileWarning -Profiles $profiles');
    // And the warning cannot become a widening: there is still one place that assigns a profile, and it is the pair.
    expect(rule.match(/Profile = '/g)?.length).toBe(1);
  });

  it('is splatted as a hashtable, which is the only shape a cmdlet can be given', () => {
    // The defect the Windows lane found first: `New-NetFirewallRule @('-DisplayName', ...)` hands `-DisplayName` to a positional parameter as a
    // value - "A positional parameter cannot be found that accepts argument '-DisplayName'." Array splatting is right for a native executable and
    // wrong for a cmdlet, and the case below asserted the contents while the call was broken.
    expect(rule).toContain('[ordered]@{');
    expect(rule).toContain('New-NetFirewallRule @parameters');
    expect(rule).not.toContain('New-NetFirewallRule @arguments');
    expect(rule).not.toContain('Get-ClinicFirewallRuleArgs');
    // And the case file refuses anything that is not a dictionary, rather than only reading its contents.
    expect(cases).toContain('$parameters -isnot [System.Collections.IDictionary]');
  });

  it('reads the rule back before it writes the record, and refuses a rule that is not the one it wrote', () => {
    // "The rule was added" and "the rule is there and allows that port" are different claims, and only the second one matters.
    const read = at(rule, '$read = Get-ClinicFirewallRule -Name $spec.Name');
    const write = at(rule, '[System.IO.File]::WriteAllText($script:RecordFile');
    expect(read).toBeLessThan(write);
    expect(rule).toContain('$test = Test-ClinicFirewallRule -Rule $read.Rule -PortFilter $read.PortFilter');
    expect(rule).toContain('if (-not $test.Ok) { throw');
    // A duplicate is refused rather than guessed between: two rules with one name is a read-back that cannot say which one allows the port.
    expect(rule).toContain('$read.Count -gt 1');
  });

  it('removes only the rule its own record names', () => {
    const removal = rule.slice(at(rule, 'function Remove-ClinicFirewallRule'));
    expect(removal).toContain('$record = Get-Content -LiteralPath $script:RecordFile -Raw | ConvertFrom-Json');
    expect(removal).toContain('Remove-NetFirewallRule -DisplayName $name');
    // Both rules come out of one record, and a record written before the name lookup existed still names its rule the old way: an installation
    // upgraded from that build has to lose its rule too.
    expect(removal).toContain('$record.rules');
    expect(removal).toContain('[string]$record.name');
    // No record means nothing of this product's is there: that is exit 3, not a failure and not a scan of the firewall for look-alikes.
    expect(removal).toContain('return 3');
  });

  it('keeps one record for the machine, in the place the uninstaller reads, and takes no data root from anybody (#1077)', () => {
    // The uninstaller runs `-Remove` and nothing else: it does not know an installation's data root. A record kept under that root was a record it could
    // not find, and the rule outlived the product.
    expect(rule).toContain("$script:RecordFile = 'C:\\ProgramData\\Kelancare\\firewall-rule.json'");
    expect(rule).not.toContain('$DataRoot');
    const call = nativeStack.split('\n').filter((line) => line.includes('$firewall = Invoke-Native'));
    expect(call).toHaveLength(1);
    expect(call[0]).not.toContain('DataRoot');
    // And the uninstaller really does pass nothing, or the two lines above are about the wrong thing.
    expect(installer).toMatch(/firewall-rule\.ps1" -Remove'/);
  });

  it('never gives its sentences to `exit` along with the code (#1107)', () => {
    // `exit (Remove-ClinicFirewallRule)` is given everything the function writes to its output. With the sentence in there, `exit` answered 0 for "nothing
    // was removed" and printed neither, and the uninstall log said the rule was gone.
    const say = rule.slice(at(rule, 'function Say {'), at(rule, 'function Get-ClinicFirewallRuleParameters'));
    expect(say).toContain('Write-Host $Text');
    expect(say).not.toMatch(/^\s*Write-Output/m);
    expect(rule).toContain('exit (Remove-ClinicFirewallRule)');
  });

  it('is a program when it is run and a library when it is dot-sourced', () => {
    // `test-firewall-rule.ps1` dot-sources this file to reach the two pure functions. Without the guard, the test would run the command block -
    // and remove rules from whatever machine it ran on.
    expect(rule).toContain("if ($MyInvocation.InvocationName -ne '.') {");
    // The case file dot-sources a *target*, so `-ProveItBites` can point it at a mutated copy in %TEMP%.
    expect(cases).toContain('. $script:target');
    expect(cases).toContain("$script:target = Join-Path $PSScriptRoot 'firewall-rule.ps1'");
  });

  it('is pure ASCII and declares the PowerShell a clinic has', () => {
    expect([...rule].every((character) => character.charCodeAt(0) < 128)).toBe(true);
    expect(rule.startsWith('#Requires -Version 5.1')).toBe(true);
    expect([...cases].every((character) => character.charCodeAt(0) < 128)).toBe(true);
    expect(cases.startsWith('#Requires -Version 5.1')).toBe(true);
  });
});

describe('the rule is written by the installation and removed by the uninstaller', () => {
  it('step 9 writes it with the port the clinic serves on, and fails the step when it cannot', () => {
    expect(nativeStack).toContain("$firewallScript = Join-Path $PSScriptRoot 'firewall-rule.ps1'");
    expect(nativeStack).toContain("'-Add', '-Port', [string]$clinicPort");
    expect(nativeStack).toContain("Fail 9 ('the clinic''s firewall rule for port '");
    // Outside the update path's `-NoStart` guards, which #1069 put around the starts and the readiness waits: an update registers the services and does
    // not start them, and it must still leave the clinic reachable. The clinic's reachability is not a consequence of starting the gateway; it is a
    // rule on the machine. In step 9, after the gateway's head and before either of the gateway's own guards.
    //
    // Where it sits is what this case is about, so it is asserted as an order and not as a count of guards. A count was here - three - and it went red
    // on a fourth guarded step that had nothing to do with the firewall (the local-CA grant's `-Wait`), which is a number every future guarded step
    // would have broken for no reason.
    const guarded = (needle: string): number => {
      // The guard has to be the statement the line sits in, not one somewhere above it: only the line break and the indent may separate them.
      const index = at(nativeStack, needle);
      const guard = nativeStack.lastIndexOf('if (-not $NoStart) {', index);
      expect(guard).toBeGreaterThan(-1);
      expect(index - guard).toBeLessThan(40);
      return guard;
    };
    const gatewayStart = guarded('$gatewayStart = Invoke-Native');
    const readiness = guarded('[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12');
    const firewall = at(nativeStack, '$firewall = Invoke-Native');
    expect(firewall).toBeGreaterThan(at(nativeStack, "Head 9 'the gateway'"));
    expect(firewall).toBeLessThan(gatewayStart);
    expect(firewall).toBeLessThan(readiness);
  });

  it('the uninstaller removes it from resources, beside the trust record, because the installed tree does not carry it', () => {
    // `Host\app` receives the program and its dependencies, not `deploy\`, and the payload that carried the script is deleted when the install
    // succeeds - so a removal script reached through the installed tree would be gone exactly when it was needed, and the rule would outlive the
    // product.
    expect(installer).toContain('"$INSTDIR\\resources\\firewall-rule.ps1" -Remove');
    expect(installer).not.toContain('$ClinicHost\\app\\deploy\\windows\\native\\firewall-rule.ps1');
    // The trust record's removal is the shape this follows: only what this product added, named by its own record.
    expect(at(installer, 'trust-root.ps1" -Remove')).toBeLessThan(at(installer, 'firewall-rule.ps1" -Remove'));
    // And the file is packaged into resources from the payload, which is where the build puts the deploy tree.
    expect(packageJson).toContain('"from": "payload/deploy/windows/native/firewall-rule.ps1"');
    expect(packageJson).toContain('"to": "firewall-rule.ps1"');
  });

  it('runs its cases in CI, and proves they bite', () => {
    // Until this step existed, `test-firewall-rule.ps1` was matched as text by the TypeScript case and never executed anywhere - five refusals and an
    // acceptance that had never run. The second invocation is the one that matters: a rule that opens the Public profile has to fail the cases, or the
    // passing run says nothing.
    expect(workflow).toContain('-File deploy\\windows\\native\\test-firewall-rule.ps1');
    expect(workflow).toContain('-File deploy\\windows\\native\\test-firewall-rule.ps1 -ProveItBites');
    expect(workflow).toContain('test-firewall-rule.ps1 does not bite');
    // One run per defect, and each mutant names the case it has to break: "something failed" is not the proof.
    for (const mutant of ['record', 'silent']) expect(workflow).toContain(`-File deploy\\windows\\native\\test-firewall-rule.ps1 -ProveItBites -Mutant ${mutant}`);
    expect(cases).toContain("param([switch]$ProveItBites, [ValidateSet('public', 'record', 'silent', 'mdns')][string]$Mutant = 'public')");
    // The name lookup on a port nobody asks on: the mutant this slice added, and the case it has to break.
    expect(workflow).toContain('-File deploy\\windows\\native\\test-firewall-rule.ps1 -ProveItBites -Mutant mdns');
    expect(cases).toContain("$script:NameRulePort = 5353' -Put '$script:NameRulePort = 5354");
    expect(cases).toContain("Profile = 'Domain,Private,Public'");
  });

  it('reads both commands out of the files that run them, and cannot reach a real firewall', () => {
    // The defect was that two callers disagreed. A case that supplied both commands itself would agree with itself.
    expect(cases).toContain('Get-InstallArguments -Path $script:nativeStack');
    expect(cases).toContain('Get-UninstallArguments -Path $script:installer');
    // And the four cmdlets are stand-ins, checked before the case runs: on an elevated machine the real ones would change its firewall.
    for (const name of ['Get-NetFirewallRule', 'Get-NetFirewallPortFilter', 'Get-NetFirewallAddressFilter', 'New-NetFirewallRule', 'Remove-NetFirewallRule']) expect(cases).toContain(`function ${name} {`);
    expect(cases).toContain("(Get-Command -Name $_).CommandType -ne 'Function'");
  });

  it('is looked for on a real machine, before the uninstall and after it (#1077)', () => {
    const lane = installerLane.slice(at(installerLane, '- name: uninstall, and nothing of it is left behind'));
    const started = at(lane, 'Start-Process -FilePath $uninstaller');
    // Before as well as after: a rule that was never there would let the second check pass without the uninstaller having done anything.
    expect(at(lane, 'if ($rules.Count -ne 1) { throw')).toBeLessThan(started);
    expect(at(lane, 'if ($rules.Count -ne 0) { throw')).toBeGreaterThan(started);
    // And the name lookup this slice added: present before the uninstall, gone after it. Half an uninstall leaves a responder strangers can find.
    expect(at(lane, 'if ($nameRules.Count -ne 1) { throw')).toBeLessThan(started);
    expect(at(lane, 'if ($nameRules.Count -ne 0) { throw')).toBeGreaterThan(started);
  });

  it('has cases that would notice the rule being wrong', () => {
    // Each of the four ways it could be wrong is refused by name, and the accepted case is there so the refusals mean something.
    expect(cases).toContain("Fixture -Profile 'Public'");
    expect(cases).toContain("Fixture -Enabled 'False'");
    expect(cases).toContain("Fixture -LocalPort '8443'");
    expect(cases).toContain("Fixture -Direction 'Outbound'");
    expect(cases).toContain("Fixture -Action 'Block'");
    expect(cases).toContain('Say \'6  the rule as this file writes it is accepted\'');
    // The expectations are literals in the case file, not read out of the file it checks: a check that takes its expected value from the thing it
    // checks agrees with a wrong value.
    expect(cases).toContain("@{ Key = 'Profile'; Value = 'Domain,Private' }");
    expect(cases).toContain("@{ Key = 'LocalPort'; Value = '443' }");
  });
});
