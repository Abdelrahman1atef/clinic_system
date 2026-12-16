// 026 (US6, R24): shared paths/constants for global-setup.ts, global-teardown.ts and the specs — kept in one
// place so a spec never hard-codes a compose path or project name.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const repoRoot = path.resolve(here, '..');
export const deployDir = path.join(repoRoot, 'deploy');
// Written fresh on every run (see global-setup.ts) — overwrites a developer's own deploy/.env, if any. This is
// deliberate, not an accident: Docker Compose (at least through v2.40) still looks for a plain `deploy/.env`
// during config resolution even when `--env-file` names a different file (confirmed by reproducing "env file
// …/.env not found" with `docker compose config` and no profiles/services at all — it is not specific to any
// one service's `env_file:` key), so pointing `--env-file` elsewhere does not avoid needing this file to exist.
// A real deployment never runs this script, and nothing here is reused outside the throwaway e2e stack.
export const envE2ePath = path.join(deployDir, '.env');
export const authStatePath = path.join(here, '.auth', 'state.json');
export const bootstrapInfoPath = path.join(here, '.auth', 'bootstrap.json');
/** 044: authenticator secrets and recovery codes by e-mail — kept across spec files (a worker restart loses module state). */
export const factorStatePath = path.join(here, '.auth', 'factors.json');
/** 044: the e2e operator — made once per stack; its authenticator secret and last used code step. */
export const operatorStatePath = path.join(here, '.auth', 'operator.json');

/** Isolates the e2e stack's containers/volumes/network from any dev stack the owner may have running. */
export const COMPOSE_PROJECT_NAME = 'clinic-e2e';

/**
 * #40: the host port the stack's `web` container is published on, chosen per run instead of fixed.
 *
 * The e2e stack used to publish `80:80`, `443:443` and `8443:8443`, so any process on a shared runner that already held one of
 * them took the whole job with `failed to bind host port 0.0.0.0:443/tcp: address already in use` - and the job then executed
 * no test at all. A collision is now impossible rather than unlikely, because the port is whatever the OS hands out.
 *
 * It is reserved *before* the containers start rather than discovered afterwards: the stack's own addresses
 * (`CLIENT_URL`, `CORS_ORIGINS`, `ADMIN_URL`, `PUBLIC_APP_URL`) are built into the containers at `up` time and the
 * verification e-mail's link is read back by `signup.spec.ts`, so the port has to be known when the `.env` is written.
 * `global-setup.ts` then checks the published mapping against this number with `docker compose port`.
 *
 * The parent process reserves it and hands it to the workers through `E2E_WEB_PORT`, which they inherit; a worker never
 * reserves a second one.
 */
async function reserveHostPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (!port) throw new Error('could not reserve a host port for the e2e stack');
  return port;
}

/** The port a stack that is already running was published on, read from the `.env` it was created with. */
function portOfRunningStack(): number | null {
  try {
    const match = /^E2E_WEB_PORT=(\d+)$/m.exec(fs.readFileSync(envE2ePath, 'utf8'));
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

// `E2E_REUSE_STACK=true` drives the suite against a stack a previous run left behind (README), so the port is that stack's,
// not a new one - a stack built before this change published on 80, which is the fallback.
const reusePort = process.env.E2E_REUSE_STACK === 'true' ? (portOfRunningStack() ?? 80) : null;
const inheritedWebPort = process.env.E2E_WEB_PORT ?? (reusePort === null ? undefined : String(reusePort));
export const webPort = inheritedWebPort ? Number(inheritedWebPort) : await reserveHostPort();
if (!inheritedWebPort) process.env.E2E_WEB_PORT = String(webPort);

/** Every address the stack is reached on, for a given host port. */
export const addressesFor = (port: number) => ({
  baseUrl: `http://localhost:${port}`,
  /** 027: the operator console, same Caddy, another host name (`*.localhost` resolves to the loopback in Chromium). */
  adminUrl: `http://admin.localhost:${port}`,
  /** 031: the public site, on the same port. */
  siteUrl: `http://site.localhost:${port}`,
});

const initialAddresses = addressesFor(webPort);
/** The clinic app's address. `:80` stays valid, so a run that pins `E2E_WEB_PORT=80` reads as it always did. */
export const baseUrl = (process.env.E2E_BASE_URL ?? initialAddresses.baseUrl).replace(/\/$/, '');
process.env.E2E_BASE_URL ??= baseUrl;
export const adminUrl = (process.env.E2E_ADMIN_URL ?? initialAddresses.adminUrl).replace(/\/$/, '');
export const siteUrl = (process.env.E2E_SITE_URL ?? initialAddresses.siteUrl).replace(/\/$/, '');

/**
 * #40: a second reservation for the same run.
 *
 * What the port selection guarantees, precisely: a *fixed* port can no longer collide, because nothing is fixed any more.
 * What it does not: the socket is released before docker binds it, so another process on the runner can take the port in
 * that window, and two concurrent runs can be handed the same just-released port. `global-setup.ts` catches a collision at
 * `up` and calls this **once** - so that window self-corrects - and a second collision fails the run loudly, because at
 * that point something is squatting on purpose and retrying would hide it.
 */
export async function reserveAnotherPort() {
  const port = await reserveHostPort();
  const addresses = addressesFor(port);
  process.env.E2E_WEB_PORT = String(port);
  process.env.E2E_BASE_URL = addresses.baseUrl;
  return { webPort: port, ...addresses };
}

export const COMPOSE_ARGS = [
  '-f', path.join('deploy', 'compose.yaml'),
  '-f', path.join('deploy', 'compose.e2e.yaml'),
  '-p', COMPOSE_PROJECT_NAME,
  '--profile', 'local-services',
  '--profile', 'local-s3',
];

export interface BootstrapInfo {
  orgName: string;
  ownerEmail: string;
  ownerPassword: string;
}
