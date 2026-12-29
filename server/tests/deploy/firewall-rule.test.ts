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
    expect(rule).not.toContain("'Public'");
    expect(rule).toContain("Direction = 'Inbound'");
    expect(rule).toContain("Action = 'Allow'");
    expect(rule).toContain("Protocol = 'TCP'");
    // The port is an argument, not a constant: the installation passes the one it serves on.
    expect(rule).toContain('LocalPort = $Port');
  });

  it('is splatted as a hashtable, which is the only shape a cmdlet can be given', () => {
    // The defect the Windows lane found first: `New-NetFirewallRule @('-DisplayName', ...)` hands `-DisplayName` to a positional parameter as a
    // value - "A positional parameter cannot be found that accepts argument '-DisplayName'." Array splatting is right for a native executable and
    // wrong for a cmdlet, and the case below asserted the contents while the call was broken.
    expect(rule).toContain('return [ordered]@{');
    expect(rule).toContain('New-NetFirewallRule @parameters');
    expect(rule).not.toContain('New-NetFirewallRule @arguments');
    expect(rule).not.toContain('Get-ClinicFirewallRuleArgs');
    // And the case file refuses anything that is not a dictionary, rather than only reading its contents.
    expect(cases).toContain('$parameters -isnot [System.Collections.IDictionary]');
  });

  it('reads the rule back before it writes the record, and refuses a rule that is not the one it wrote', () => {
    // "The rule was added" and "the rule is there and allows that port" are different claims, and only the second one matters.
    const read = at(rule, '$read = Get-ClinicFirewallRule -Name $Name');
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
    // No record means nothing of this product's is there: that is exit 3, not a failure and not a scan of the firewall for look-alikes.
    expect(removal).toContain('return 3');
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
    // Outside the update path's three `-NoStart` guards, which #1069 put around the starts and the readiness waits: an update registers the services
    // and does not start them, and it must still leave the clinic reachable. The clinic's reachability is not a consequence of starting the gateway;
    // it is a rule on the machine. In step 9, before the gateway's own guard - so outside it - and after step 8's guard has closed.
    const guards = [...nativeStack.matchAll(/if \(-not \$NoStart\) \{/g)].map((match) => match.index ?? -1);
    expect(guards.length).toBe(3);
    const firewall = at(nativeStack, '$firewall = Invoke-Native');
    expect(firewall).toBeGreaterThan(at(nativeStack, "Head 9 'the gateway'"));
    expect(firewall).toBeLessThan(guards[1]);
    expect(firewall).toBeLessThan(guards[2]);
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
    expect(cases).toContain('param([switch]$ProveItBites)');
    expect(cases).toContain("Profile = 'Domain,Private,Public'");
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
