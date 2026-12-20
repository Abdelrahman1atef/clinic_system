import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

/**
 * T021 (079 WP-27): the callback the trust step compiles has to compile.
 *
 * `installer/trust-root.ps1.in` compiles a C# type at run time, because Windows PowerShell 5.1 cannot take a scriptblock as the TLS certificate
 * callback. A type that does not compile turns the trust step into ten failed fetches and a store timeout - the shape a clinic would read as "the
 * server is down" - so the compile is checked here rather than inferred from the source. Text assertions in `manifest.test.mjs` are fast feedback;
 * they passed on a definition that could not build, which is why this case runs the compiler.
 *
 * It runs wherever `powershell` or `pwsh` is on PATH and skips with a reason where neither is: the Linux runner has no PowerShell, so this is a
 * check for a developer's machine and for the Windows job, not for `desktop-check`.
 */
const root = path.resolve(import.meta.dirname, '..');

test('the trust step\'s callback type compiles', (t) => {
  const installer = fs.readFileSync(path.join(root, 'installer/trust-root.ps1.in'), 'utf8');
  const block = installer.match(/Add-Type -TypeDefinition @'\r?\n([\s\S]*?)\r?\n'@/);
  assert.ok(block, 'the type definition is a here-string in the script');
  const source = block[1];

  const shell = ['powershell', 'pwsh'].find((name) => {
    const probe = spawnSync(name, ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { encoding: 'utf8' });
    return probe.status === 0;
  });
  if (!shell) {
    t.skip('no PowerShell on PATH here: the compile is checked where the type runs (a Windows machine, or the Windows job)');
    return;
  }

  assert.ok(source.trim().length > 0, 'the here-string has a type in it');

  // The C# goes in a `.cs` file and the probe hands it to `Add-Type -TypeDefinition`, the way the product does. Writing it into a `.ps1` and running
  // that as a script makes PowerShell parse `using System.Net.Security;` as its own `using` statement, so the compiler never sees the type - which is
  // how the first version of this check failed both jobs.
  const sourceFile = path.join(os.tmpdir(), `clinic-trust-${process.pid}.cs`);
  const probeFile = path.join(os.tmpdir(), `clinic-trust-${process.pid}.ps1`);
  fs.writeFileSync(sourceFile, source);
  // Compiling and assigning are two facts: 5.1 refuses a `PSMethod` where `RemoteCertificateValidationCallback` is wanted, so the delegate is built
  // and the property set here as well.
  fs.writeFileSync(
    probeFile,
    [
      "$ErrorActionPreference = 'Stop'",
      'Add-Type -TypeDefinition (Get-Content -LiteralPath $args[0] -Raw)',
      "if (-not ('ClinicTrust' -as [type])) { throw 'the type did not load' }",
      '$accept = [System.Delegate]::CreateDelegate([System.Net.Security.RemoteCertificateValidationCallback], [ClinicTrust].GetMethod(\'Accept\'))',
      '[Net.ServicePointManager]::ServerCertificateValidationCallback = $accept',
      '[Net.ServicePointManager]::ServerCertificateValidationCallback = $null',
      '',
    ].join('\n'),
  );
  try {
    const compiled = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-File', probeFile, sourceFile], { encoding: 'utf8' });
    assert.equal(compiled.status, 0, `Add-Type failed: ${(compiled.stderr || compiled.stdout || '').trim()}`);
  } finally {
    fs.rmSync(sourceFile, { force: true });
    fs.rmSync(probeFile, { force: true });
  }
});
