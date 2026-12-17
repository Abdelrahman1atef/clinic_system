import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { BASE_ENV, LOCAL_ENV } from './env-guard-cases';

/**
 * T029-01 (079 WP-06): the local edge mode - HTTPS from the clinic's own certificate authority.
 *
 * The security property this file exists for is a negative one: the profile that runs disconnected must carry **no public
 * certificate machinery at all**. No ACME (there is no authority to reach), no `on_demand_tls` and no `ask` (there are no clinic
 * addresses to certify, and the ask endpoint would be a network surface with nothing behind it), and no email or `tls <address>`
 * (a public certificate cannot be obtained without a public CA). That is asserted against the Caddyfile **with its comments
 * stripped**, because the prose in that file names all of these on purpose, and a scan that reads comments would pass a file that
 * also had them in code.
 *
 * The second property is that a clinic cannot end up believing it is secure when it is not: a certificate that cannot be issued is
 * a start-up failure, never a silent fall back to an untrusted one, and the address the browser is sent to must be a name that
 * resolves on that machine - a loopback address is refused with the line to add and where to add it.
 */

const repoRoot = path.resolve(__dirname, '../../..');
const modes = path.join(repoRoot, 'deploy/modes');

/** The Caddyfile as Caddy reads it: comments removed, so prose about `on_demand` is never mistaken for the directive. */
const code = (file: string): string =>
  fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.replace(/\s+#.*$/, ''))
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');

describe('EDGE_MODE=local carries no public certificate machinery', () => {
  const local = code(path.join(modes, 'local.caddy'));

  it('certifies every site from the local CA', () => {
    expect(local).toMatch(/\(edge_global\)\s*\{[^}]*\blocal_certs\b/);
  });

  it.each(['on_demand', 'on_demand_tls', 'ask', 'acme', 'acme_ca', 'email', 'tls '])('has no %s', (directive) => {
    expect(local).not.toContain(directive);
  });

  it('serves no catch-all site, because a disconnected installation has no clinic addresses', () => {
    // The snippet must exist (the Caddyfile imports it) and must be empty.
    const empty = /\(edge_sites\)\s*\{\s*\}/.exec(local);
    expect(empty).not.toBeNull();
    expect(local).not.toContain('https://');
  });

  it('proves the scan reads code rather than comments', () => {
    // The same directives are named in the file's prose; if stripping broke, this file would fail above for the wrong reason.
    const raw = fs.readFileSync(path.join(modes, 'local.caddy'), 'utf8');
    expect(raw).toContain('on_demand_tls');
    expect(raw.toLowerCase()).toContain('acme');
    expect(local).not.toContain('on_demand_tls');
  });

  it('and the same scan finds them where they belong, in the hosted mode', () => {
    const hosted = code(path.join(modes, 'caddy.caddy'));
    expect(hosted).toContain('on_demand_tls');
    expect(hosted).toContain('ask ');
  });
});

/**
 * Start `config/env.ts` against a complete environment - not a hand-built object - and return what it refused with, or null.
 * `jest.resetModules()` makes the import-time guard run again for the next case.
 */
const startUp = (env: Record<string, string>): string | null => {
  const saved = { ...process.env };
  jest.resetModules();
  try {
    for (const [name, value] of Object.entries(env)) process.env[name] = value;
    require('../../src/config/env');
    return null;
  } catch (error: any) {
    return error?.message ?? String(error);
  } finally {
    process.env = saved;
  }
};

describe('EDGE_MODE=local starts a production installation without a certificate secret', () => {
  it('starts with no TLS_ASK_TOKEN at all, because nothing is ever asked', () => {
    expect(startUp({ ...LOCAL_ENV, EDGE_MODE: 'local', TLS_ASK_TOKEN: '' })).toBeNull();
  });

  it('starts when a token is supplied anyway - unused, not a failure', () => {
    expect(startUp({ ...LOCAL_ENV, EDGE_MODE: 'local', TLS_ASK_TOKEN: 't'.repeat(44) })).toBeNull();
  });

  it('still requires the token where it protects something: EDGE_MODE=caddy', () => {
    expect(startUp({ ...BASE_ENV, EDGE_MODE: 'caddy', TLS_ASK_TOKEN: '' })).toContain('TLS_ASK_TOKEN');
  });

  it('refuses a mode it does not know, and names the three it does', () => {
    const message = startUp({ ...LOCAL_ENV, EDGE_MODE: 'acme-everywhere' });
    expect(message).toContain('EDGE_MODE');
    for (const mode of ['caddy', 'local', 'proxy']) expect(message).toContain(mode);
  });
});

describe('the address the clinic is sent to has to resolve on its own machine', () => {
  it('refuses a loopback CLIENT_URL and says which file to edit, for a local installation', () => {
    const message = startUp({ ...LOCAL_ENV, EDGE_MODE: 'local', CLIENT_URL: 'https://localhost:8443' });
    expect(message).toContain('points at a local host');
    expect(message).toContain('/etc/hosts');
    expect(message).toContain('drivers\\etc\\hosts');
    expect(message).toContain('local certificate');
  });

  it('keeps the hosted wording for a hosted installation', () => {
    const message = startUp({ ...BASE_ENV, CLIENT_URL: 'https://localhost:5173' });
    expect(message).toContain("set the clinic's real https address");
    expect(message).not.toContain('/etc/hosts');
  });
});

describe('the web entrypoint maps every mode to a scheme and refuses the rest', () => {
  const entrypoint = fs.readFileSync(path.join(repoRoot, 'deploy/web-entrypoint.sh'), 'utf8');

  it('serves https in local mode, like the default', () => {
    expect(entrypoint).toMatch(/\n\s*local\) EDGE_SCHEME="" ;;/);
  });

  it('names all three modes when it refuses one', () => {
    const line = entrypoint.split('\n').find((l) => l.includes('EDGE_MODE must be')) ?? '';
    for (const mode of ['caddy', 'local', 'proxy']) expect(line).toContain(mode);
  });

  it('is valid shell', () => {
    expect(() => execFileSync('sh', ['-n', path.join(repoRoot, 'deploy/web-entrypoint.sh')])).not.toThrow();
  });
});

describe('the run script refuses to start a clinic the machine cannot reach by name', () => {
  const script = path.join(repoRoot, 'deploy/local/start.sh');

  it('exists, is executable and is valid shell', () => {
    expect(fs.statSync(script).mode & 0o111).toBeGreaterThan(0);
    expect(() => execFileSync('sh', ['-n', script])).not.toThrow();
  });

  it('strips CRLF from the name it reads out of .env', () => {
    // A .env saved by a Windows editor has CRLF, and the name would carry a trailing ^M into the hosts check.
    const text = fs.readFileSync(script, 'utf8');
    expect(text).toMatch(/tr -d '\\r'/);
  });

  it('records the mode in .env rather than exporting it for one run', () => {
    // A mode exported for one run leaves the next plain `docker compose up` serving the public-CA mode, and nothing says so.
    const text = fs.readFileSync(script, 'utf8');
    expect(text).toContain('EDGE_MODE=local written to .env');
    expect(text).toMatch(/no \.env in \$ROOT/);
    expect(text).toContain("grep -q '^EDGE_MODE=local' .env || die");
  });

  it('refuses a loopback name outright', () => {
    let message = '';
    let status: number | null = null;
    try {
      execFileSync('sh', [script, 'localhost'], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error: any) {
      status = error.status;
      message = String(error.stderr ?? '');
    }
    expect(status).toBe(1);
    expect(message).toContain('loopback');
  });

  it('prints the hosts line and both platforms when the name does not resolve', () => {
    // A name that cannot be in any hosts file, so the assertion does not depend on this machine's configuration.
    let message = '';
    try {
      execFileSync('sh', [script, 'clinic-does-not-resolve.invalid'], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error: any) {
      message = String(error.stdout ?? '');
    }
    expect(message).toContain('127.0.0.1 clinic-does-not-resolve.invalid');
    expect(message).toContain('/etc/hosts');
    expect(message).toContain('drivers\\etc\\hosts');
  });
});

describe('trusting the local root is idempotent and written down for both platforms', () => {
  const script = path.join(repoRoot, 'deploy/local/trust-root.sh');

  it('exists, is executable and is valid shell', () => {
    expect(fs.statSync(script).mode & 0o111).toBeGreaterThan(0);
    expect(() => execFileSync('sh', ['-n', script])).not.toThrow();
  });

  it('installs on Linux by fingerprint, so a second run is a no-op', () => {
    const text = fs.readFileSync(script, 'utf8');
    expect(text).toContain('update-ca-certificates');
    expect(text).toContain('already trusted');
    expect(text).toContain('-fingerprint -sha256');
  });

  it('prints the Windows commands, run twice, because the clinic install is Windows-first', () => {
    const out = execFileSync('sh', [script, '--windows'], { encoding: 'utf8' });
    const adds = out.split('\n').filter((line) => line.includes('certutil -addstore -f Root'));
    expect(adds).toHaveLength(2);
    expect(out).toContain('Administrator');
    expect(out).toContain('Firefox');
  });

  it('refuses an argument it does not understand instead of doing something', () => {
    let status: number | null = null;
    try {
      execFileSync('sh', [script, '--force'], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error: any) {
      status = error.status;
    }
    expect(status).toBe(2);
  });

  it('fails loudly when there is no stack to read the root from, rather than reporting success', () => {
    // No docker in this environment, and the script says so and exits non-zero instead of pretending the root is trusted.
    let output = '';
    let status: number | null = null;
    try {
      execFileSync('sh', [script], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error: any) {
      status = error.status;
      output = String(error.stderr ?? '');
    }
    expect(status).not.toBe(0);
    expect(output).toMatch(/docker|not running|root/i);
  });
});
