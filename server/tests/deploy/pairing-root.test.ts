import fs from 'fs';
import path from 'path';

/**
 * 079 (T029, G19): the root a pairing code carries, and where the installed API reads it from.
 *
 * The unit cases for the pairing exchange set `LOCAL_CA_ROOT` themselves, which is exactly how an installation that never wrote it could pass them: the
 * test arranged the condition instead of checking the real one. On a machine that variable is the difference between a code and `409
 * pairing_unavailable`, so this holds the two halves that make it real - the installation writes the key, and the Windows lane checks the file it
 * names against the certificate the gateway actually serves.
 */

const ROOT = path.resolve(__dirname, '../../..');
const nativeStack = fs.readFileSync(path.join(ROOT, 'deploy/windows/native/native-stack.ps1'), 'utf8');
const caddyfile = fs.readFileSync(path.join(ROOT, 'deploy/windows/native/Caddyfile'), 'utf8');
const fingerprint = fs.readFileSync(path.join(ROOT, 'server/src/modules/device/device.fingerprint.ts'), 'utf8');
const workflow = fs.readFileSync(path.join(ROOT, '.github/workflows/windows-native.yml'), 'utf8');

describe('the pairing root, from the installation to the exchange', () => {
  it('is written into the .env the services read, at the path Caddy puts its own authority', () => {
    // The same layout the gateway serves at /local-ca.crt, and the same storage root the Caddyfile is given.
    expect(nativeStack).toContain("Set-DotEnvValue -Path $envFile -Key 'LOCAL_CA_ROOT' -Value $localCaRoot");
    // Derived from the gateway's own storage root, in the step that decides it - not from a path rebuilt in step 3, where that value does not exist yet.
    expect(nativeStack).toContain("$localCaRoot = Join-Path (Join-Path (Join-Path $caddyData 'pki') 'authorities') (Join-Path 'local' 'root.crt')");
    const caddyData = nativeStack.indexOf("$caddyData = Join-Path $secretsDir 'caddy'");
    const localCa = nativeStack.indexOf('$localCaRoot = Join-Path');
    expect(caddyData).toBeGreaterThan(-1);
    expect(localCa).toBeGreaterThan(caddyData);
    // The gateway's storage root is that same `caddy` directory: the Caddyfile reads it from the environment the service is given.
    expect(caddyfile).toContain('root "{$CLINIC_CADDY_DATA}"');
    expect(nativeStack).toContain("'CLINIC_CADDY_DATA=' + $caddyData");
    expect(nativeStack).toContain("$caddyData = Join-Path $secretsDir 'caddy'");
    // And the path the gateway serves the root from, which is what a joining machine compares against.
    expect(caddyfile).toContain('handle /local-ca.crt {');
    expect(caddyfile).toContain('root * "{$CLINIC_CADDY_DATA}/pki/authorities/local"');
    expect(caddyfile).toContain('rewrite * /root.crt');
  });

  it('is declared in the template the installation writes its .env from', () => {
    // The first run at ec5e23de is why this case exists. `Set-DotEnvValue` replaces a line and refuses to invent one, so an installation whose template
    // has no `LOCAL_CA_ROOT` line throws at step 9 instead of setting the key - three Windows jobs, one missing line. The template is
    // `deploy/env.local.example`, which is what `start.sh --init` copies; a key declared in `server/.env.example` alone never reaches a machine.
    const template = fs.readFileSync(path.join(ROOT, 'deploy/env.local.example'), 'utf8');
    const start = fs.readFileSync(path.join(ROOT, 'deploy/local/start.sh'), 'utf8');
    expect(template).toMatch(/^LOCAL_CA_ROOT=$/m);
    expect(start).toContain('deploy/env.local.example >"$ENV_FILE"');
    // Declared empty, and empty is the answer a hosted installation gives: the API refuses to mint a code rather than handing out the fingerprint of
    // nothing. A value here would be a path from whichever machine wrote the template.
    expect(template).not.toMatch(/^LOCAL_CA_ROOT=.+$/m);
  });

  it('is the variable the exchange reads, by that name', () => {
    // The name is the contract between a PowerShell line and a TypeScript module: a rename on either side is a clinic where every code is refused.
    expect(fingerprint).toContain('process.env.LOCAL_CA_ROOT');
  });

  it('is checked on a Windows machine against the certificate the gateway serves', () => {
    // The lane reads the .env the installed service receives - not one a test supplied - and compares the file's fingerprint with the one served at
    // /local-ca.crt. A unit case cannot make that comparison: it has no gateway.
    expect(workflow).toContain("Select-String -LiteralPath $envFile -Pattern '^LOCAL_CA_ROOT=(.+)$'");
    expect(workflow).toContain('Invoke-WebRequest -Uri \'https://clinic.local/local-ca.crt\'');
    expect(workflow).toContain('if ($local -ne $servedHash)');
    // Written to a file and read as text: `Invoke-WebRequest` hands a non-text content type back as bytes, and Caddy serves a `.crt` as
    // `application/x-x509-ca-cert` - the step's first run matched nothing in a row of numbers and reported "no certificate".
    expect(workflow).toContain('-SkipCertificateCheck -OutFile $servedPath');
    expect(workflow).not.toContain('$served.Content');
    // And after the install, not before it: the .env this reads is the one native-stack wrote.
    const install = workflow.indexOf('native-stack.ps1 -PostgresZip');
    const check = workflow.indexOf("Select-String -LiteralPath $envFile -Pattern '^LOCAL_CA_ROOT=");
    expect(install).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(install);
  });
});
