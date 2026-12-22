// 026 (US6, R24, FR-036): brings up the real built images (`deploy/compose.yaml` + `deploy/compose.e2e.yaml`)
// against a throwaway database/storage, waits for `/health/ready`, creates the MinIO bucket and bootstraps the
// first organisation + Owner — everything `critical-path.spec.ts` and `arabic.spec.ts` need before a browser
// opens. Runs once for the whole Playwright run (`playwright.config.ts` globalSetup).
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { S3Client, CreateBucketCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import {
  authStatePath,
  bootstrapInfoPath,
  factorStatePath,
  operatorStatePath,
  COMPOSE_ARGS,
  adminUrl,
  baseUrl,
  deployDir,
  envE2ePath,
  repoRoot,
  reserveAnotherPort,
  webPort,
  type BootstrapInfo,
} from './env';
import { E2E_MARKER, assertSafeToWrite } from './guard';
import { budgetMs, installPhaseSignalHandlers, phase } from './phases';

/**
 * #40: read on every poll, because a retry can re-reserve the port, and no fallback to port 80 - a silent default to the
 * fixed port this PR removes is the thing a future reader would copy. `env.ts` sets `E2E_BASE_URL` before this module loads.
 */
const healthUrl = () => {
  const base = process.env.E2E_BASE_URL;
  if (!base) throw new Error('E2E_BASE_URL is not set - e2e/env.ts owns the stack address and must be imported first');
  return `${base}/health/ready`;
};
const READY_TIMEOUT_MS = 180_000;
const READY_POLL_MS = 2_000;

const MINIO_USER = 'clinic';
const MINIO_PASSWORD = 'clinic-e2e-minio-password';
const S3_BUCKET = 'clinic-e2e';

const randomSecret = (bytes: number) => crypto.randomBytes(bytes).toString('base64url');

/** Spec §6 rule 7 (8+ chars, upper, lower, digit) and not a known weak password or the e-mail's local part. */
const ownerPassword = () => `E2e-${randomSecret(9)}1Aa`;

/**
 * #40: all of the file or none of it.
 *
 * `deploy/.env` is read back by `docker compose` during config resolution (env.ts:12-18 explains why the file has to exist
 * even when `--env-file` names another one) and by `portOfRunningStack()` on a reuse run, so a process that dies between the
 * truncate and the last byte leaves a file that parses as something else - a half-written `E2E_WEB_PORT=` line falls back to
 * port 80, which is the fixed port this change removes, and the run then fails on a connection refused with nothing pointing
 * at the write. A temp file renamed over the target is atomic within one directory: a reader sees the old file or the new
 * one, never a torn one.
 */
function writeEnvFile(vars: Record<string, string>) {
  const lines = [E2E_MARKER, ...Object.entries(vars).map(([key, value]) => `${key}=${value}`)];
  fs.mkdirSync(deployDir, { recursive: true });
  const temp = `${envE2ePath}.${process.pid}.tmp`;
  const fd = fs.openSync(temp, 'w', 0o600);
  try {
    fs.writeFileSync(fd, lines.join('\n') + '\n', 'utf8');
    // The bytes are on disk before the name points at them, so a crash cannot leave a renamed-but-empty file behind.
    fs.fsyncSync(fd);
  } catch (err) {
    fs.closeSync(fd);
    fs.rmSync(temp, { force: true });
    throw err;
  }
  fs.closeSync(fd);
  fs.renameSync(temp, envE2ePath);
}

function compose(args: string[], options: { allowFailure?: boolean; budgetFor?: string } = {}) {
  try {
    execFileSync('docker', ['compose', ...COMPOSE_ARGS, ...args], {
      cwd: repoRoot,
      stdio: 'inherit',
      // 079 (#278): a stalled daemon used to hold this call until the job's cap. The budget is the phase's, and `execFileSync`
      // kills the child on expiry - a JavaScript timer cannot interrupt a synchronous call, so the bound has to be its own.
      timeout: budgetMs(options.budgetFor ?? 'start the stack'),
      killSignal: 'SIGKILL',
    });
  } catch (err) {
    if (!options.allowFailure) throw err;
    console.warn(`docker compose ${args.join(' ')} failed (ignored): ${(err as Error).message}`);
  }
}

/**
 * #341: the bounded `npm ci` inside `server/Dockerfile` / `deploy/web.Dockerfile` is the one build failure that gets a second
 * attempt, and the rule is the same one `deploy/backup/lib/build-retry.sh` applies to the rehearsal's image. A stalled registry
 * says nothing about the code under test, so one more attempt is worth the minutes; a real build error must fail on the first
 * attempt. The match is on the guard's own sentence rather than the exit code, because 143 also arrives from a cancelled job.
 * Each attempt keeps the same budget, so a stall costs at most two bounded attempts.
 */
const REGISTRY_STALL = 'did not finish within 300s: the package registry stalled';

function buildImages(args: string[]): void {
  const attempt = (): { ok: boolean; output: string } => {
    try {
      const stdout = execFileSync('docker', ['compose', ...COMPOSE_ARGS, ...args], {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: budgetMs('build the images'),
        killSignal: 'SIGKILL',
      });
      process.stdout.write(stdout);
      return { ok: true, output: stdout };
    } catch (err) {
      const failure = err as { stdout?: string; stderr?: string; message?: string };
      const output = `${failure.stdout ?? ''}${failure.stderr ?? ''}`;
      process.stderr.write(output);
      return { ok: false, output: output || String(failure.message ?? '') };
    }
  };

  const first = attempt();
  if (first.ok) return;
  if (!first.output.includes(REGISTRY_STALL)) {
    throw new Error(`docker compose ${args.join(' ')} failed:\n${first.output}`);
  }
  // Visible on purpose: a reader comparing timings must be able to see that the second attempt is a retry, not a slow first try.
  console.log('  RETRY  the package registry stalled under the bounded install: retrying the image build once');
  const second = attempt();
  if (second.ok) {
    console.log('  PASS  the images built on the second attempt (the registry stalled on the first)');
    return;
  }
  throw new Error(
    `docker compose ${args.join(' ')} failed on either attempt: the registry stalled under the bounded install both times:\n${second.output}`,
  );
}

/**
 * #40: `up` with its output captured, because a port collision has to be recognised from the daemon's own words
 * (`address already in use`) rather than guessed at from a non-zero exit. The output is echoed either way.
 */
function composeUp(args: string[]): { ok: boolean; output: string } {
  try {
    const stdout = execFileSync('docker', ['compose', ...COMPOSE_ARGS, ...args], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: budgetMs('start the stack'),
      killSignal: 'SIGKILL',
    });
    process.stdout.write(stdout);
    return { ok: true, output: stdout };
  } catch (err) {
    const failure = err as { stdout?: string; stderr?: string; message?: string };
    const output = `${failure.stdout ?? ''}${failure.stderr ?? ''}`;
    process.stderr.write(output);
    return { ok: false, output: output || String(failure.message ?? '') };
  }
}

async function waitForReady() {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let lastError = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(healthUrl());
      if (res.status === 200) {
        const body = (await res.json()) as { data?: { status?: string } };
        if (body.data?.status === 'ready') return;
      }
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = (err as Error).message;
    }
    await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS));
  }
  // #288: the containers are gone by the time anything else could read them. Playwright runs the global teardown even when setup throws, and the teardown
  // removes the stack - so the `api and web container logs` step in CI found an empty stack and a red run came back as `HTTP 503` with no cause, which is how
  // a queue that could not create its schema took a person reading the images by hand to find. Printed here, while the stack that failed still exists.
  compose(['logs', '--no-color', '--tail=200', 'api', 'web'], { allowFailure: true });
  throw new Error(`stack never became ready at ${healthUrl()} (last: ${lastError})`);
}

async function ensureBucket() {
  const client = new S3Client({
    endpoint: 'http://localhost:9000',
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId: MINIO_USER, secretAccessKey: MINIO_PASSWORD },
  });
  const deadline = Date.now() + 60_000;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      try {
        await client.send(new HeadBucketCommand({ Bucket: S3_BUCKET }));
      } catch {
        await client.send(new CreateBucketCommand({ Bucket: S3_BUCKET }));
      }
      return;
    } catch (err) {
      lastError = err;
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }
  throw new Error(`minio never became reachable to create the bucket: ${(lastError as Error)?.message}`);
}

/**
 * `docker compose exec`'s own wrapper exit code has been observed to come back non-zero here even though the
 * containerised command printed its success line and actually did the work (Docker Desktop's hijacked-stream
 * handling on Windows, not anything in bootstrap.ts) — so this never trusts the exec call's exit code alone.
 * It always verifies the Owner genuinely exists with a second, independent `psql` check before returning.
 */
function bootstrap(): BootstrapInfo {
  const orgName = 'Pilot E2E';
  const ownerEmail = 'owner@e2e.clinic.test';
  const password = ownerPassword();

  const script = [
    `printf '%s' '${password}' > /tmp/owner-password`,
    'OWNER_PASSWORD_FILE=/tmp/owner-password node dist/cli/bootstrap.js ' +
      // #250: the country is required now - a clinic is created by this command, so this is the step that names where it is.
      `--org-name "${orgName}" --country "SA" --owner-email "${ownerEmail}" --owner-first-name "Pilot" --owner-last-name "Owner"`,
  ].join(' && ');

  try {
    execFileSync('docker', ['compose', ...COMPOSE_ARGS, 'exec', '-T', 'api', 'sh', '-c', script], {
      cwd: repoRoot,
      stdio: 'inherit',
      timeout: budgetMs('bootstrap the first organisation'),
      killSignal: 'SIGKILL',
    });
  } catch (err) {
    console.warn(`bootstrap: exec reported a failure (verifying directly before giving up): ${(err as Error).message}`);
  }

  verifyOwnerExists(ownerEmail);
  return { orgName, ownerEmail, ownerPassword: password };
}

/**
 * 079 (#153): `--set-password` as the clinic's own database role. The unit tests run as the owner role, which row-level security does not apply to,
 * so they pass whether or not the command scopes its look-up - and on a clinic's machine an unscoped look-up answers "no account with that e-mail"
 * for the clinic's own Owner. This is the check that fails when that regresses.
 */
async function verifyOfflineReset(info: BootstrapInfo) {
  const reset = (password: string) => {
    const script = [
      `printf '%s' '${password}' > /tmp/owner-password`,
      `OWNER_PASSWORD_FILE=/tmp/owner-password node dist/cli/bootstrap.js --set-password "${info.ownerEmail}"`,
      // The password is on disk in the container only for as long as the command needs it. A credential left behind is the kind of thing that turns
      // up in a log or in a support bundle.
      'rm -f /tmp/owner-password',
    ].join(' && ');
    execFileSync('docker', ['compose', ...COMPOSE_ARGS, 'exec', '-T', 'api', 'sh', '-c', script], {
      cwd: repoRoot,
      stdio: 'inherit',
      timeout: budgetMs("reset the Owner's password"),
      killSignal: 'SIGKILL',
    });
  };
  const signIn = async (password: string) => {
    const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: info.ownerEmail, password }),
    });
    return response.status;
  };

  const second = `E2e-Reset-${randomSecret(9)}1Aa`;
  reset(second);
  const withNew = await signIn(second);
  if (withNew !== 200) throw new Error(`--set-password: sign-in with the new password answered ${withNew}, not 200`);
  const withOld = await signIn(info.ownerPassword);
  if (withOld !== 401) throw new Error(`--set-password: the old password still answers ${withOld}, not 401`);
  reset(info.ownerPassword);
  const back = await signIn(info.ownerPassword);
  if (back !== 200) throw new Error(`--set-password: signing in after putting the password back answered ${back}, not 200`);
}

function verifyOwnerExists(email: string) {
  const out = execFileSync(
    'docker',
    [
      'compose', ...COMPOSE_ARGS, 'exec', '-T', 'postgres',
      'psql', '-U', 'clinic', '-d', 'clinic_e2e', '-tAc', `select 1 from users where email = '${email}'`,
    ],
    { cwd: repoRoot, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL' },
  );
  if (out.trim() !== '1') {
    throw new Error(`bootstrap: owner ${email} was not created (psql check returned "${out.trim()}")`);
  }
}

/** 027: the master key the API refuses to boot without in production — a fresh one per run, in the mounted secrets folder. */
function writeMasterKeyFile() {
  const dir = path.join(deployDir, 'secrets');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'platform-master-key.json'), JSON.stringify({ keys: { k1: crypto.randomBytes(32).toString('base64') } }), 'utf8');
}

export default async function globalSetup() {
  installPhaseSignalHandlers();
  assertSafeToWrite(deployDir); // D1 (OPS-07): never over a real deployment's .env or master key
  writeMasterKeyFile();
  const postgresPassword = randomSecret(24);
  const redisPassword = randomSecret(24);
  // Audit 2026-10-19 (AUD-08): since 028 production refuses a database role that bypasses row-level security — the API
  // connects as clinic_app, cross-organisation work as clinic_bypass, and only migrations as the owner (the migrate job
  // creates both roles with these passwords first).
  const appPassword = randomSecret(24);
  const bypassPassword = randomSecret(24);
  const storePassword = randomSecret(9);
  const database = (user: string, password: string) => `postgresql://${user}:${password}@postgres:5432/clinic_e2e?schema=public`;

  const stackEnv: Record<string, string> = {
    NODE_ENV: 'production',
    // Finish plan B1 review: the e2e stack runs as `staging` — it needs the log channels and plain-http origins, which production refuses.
    APP_ENV: 'staging',
    // (production defaults the gateway to `none`; keep it, so staging's sandbox default does not change what the journeys see)
    PAYMENT_GATEWAY: 'none',
    PORT: '5000',
    SITE_ADDRESS: ':80',
    IMAGE_TAG: 'e2e',
    // #73: the same default the deploy files carry, so the e2e stack's image names match what a deploy would pull.
    IMAGE_REGISTRY: 'ghcr.io/abdelrahman1atef',

    POSTGRES_DB: 'clinic_e2e',
    POSTGRES_USER: 'clinic',
    POSTGRES_PASSWORD: postgresPassword,
    DATABASE_URL: database('clinic_app', appPassword),
    DATABASE_BYPASS_URL: database('clinic_bypass', bypassPassword),
    DATABASE_MIGRATION_URL: database('clinic', postgresPassword),
    DB_APP_PASSWORD: appPassword,
    DB_BYPASS_PASSWORD: bypassPassword,
    // 079 (#270): the store role. The API and the demo seed both touch the claim/lock rows (the campaign tick takes a lock), and a process without this refuses
    // the operation rather than running it unprotected - which in the e2e stack means the API never becomes ready.
    DB_STORE_PASSWORD: storePassword,
    DATABASE_SESSION_STORE_URL: database('app_session_store', storePassword),
    // 079 (#279): the queue's own role. `migrate` runs `queue-schema` after the migrations, which creates pg-boss's objects as the owner and grants this role
    // through the owner's default privileges; the API then starts the queue with `migrate: false` on this connection.
    DB_QUEUE_PASSWORD: storePassword,
    DATABASE_QUEUE_URL: database('app_queue', storePassword),
    // 031: signs the public site's bot check — production refuses to start without 32+ characters.
    PUBLIC_CHALLENGE_SECRET: randomSecret(48),
    // 043: production refuses to start without a backup heartbeat; the e2e stack runs no backup, so nothing pings it.
    BACKUP_HEARTBEAT_URL: 'https://heartbeat.invalid/e2e',
    // 044: the only e-invoicing provider is the sandbox — production refuses it unless acknowledged.
    ALLOW_SANDBOX_EINVOICING: 'true',

    REDIS_HOST: 'redis',
    REDIS_PORT: '6379',
    REDIS_DB: '0',
    REDIS_PASSWORD: redisPassword,

    JWT_SECRET: randomSecret(48),
    JWT_EXPIRES_IN: '15m',
    JWT_REFRESH_EXPIRES_IN: '7d',

    UPLOAD_DIR: '/app/uploads',
    MAX_FILE_SIZE: '20971520',
    STORAGE_DRIVER: 's3',
    S3_ENDPOINT: 'http://minio:9000',
    S3_REGION: 'us-east-1',
    S3_BUCKET,
    S3_ACCESS_KEY_ID: MINIO_USER,
    S3_SECRET_ACCESS_KEY: MINIO_PASSWORD,
    S3_FORCE_PATH_STYLE: 'true',
    S3_SERVER_SIDE_ENCRYPTION: 'AES256',

    // Audit MSG-04 / C7-25: production refuses `log` providers and a missing TLS_ASK_TOKEN — the e2e stack acknowledges the first and sets the second.
    ALLOW_LOG_CHANNELS: 'true',
    // Audit C7-27: the e2e stack is served on plain http://localhost — acknowledged.
    ALLOW_LOCAL_ORIGINS: 'true',
    TLS_ASK_TOKEN: randomSecret(48),
    WHATSAPP_PROVIDER: 'log',
    SMS_PROVIDER: 'log',
    EMAIL_PROVIDER: 'log',
    // F2: the platform's own e-mails (sign-up verification, reset, invitations) go to the Mailpit sink of compose.e2e.yaml.
    SMTP_HOST: 'mailpit',
    SMTP_PORT: '1025',
    SMTP_REQUIRE_TLS: 'false',
    EMAIL_FROM: 'no-reply@e2e.clinic.test',
    CAMPAIGN_RATE_PER_MINUTE: '600',

    LOG_LEVEL: 'info',
    // #40: the port the run chose (env.ts). The verification e-mail's link is built from CLIENT_URL and read back by
    // signup.spec.ts, so these have to carry it - which is why the port is reserved before the stack starts.
    CLIENT_URL: baseUrl,
    CORS_ORIGINS: baseUrl,
    E2E_WEB_PORT: String(webPort),
    TRUST_PROXY: '1',
    COOKIE_SECURE: 'true',

    // 027: the operator console on plain HTTP at admin.localhost (Chromium resolves *.localhost to the loopback).
    // #40: ADMIN_ADDRESS is Caddy's, not the browser's. `deploy/Caddyfile:163` pastes it into a site address
    // (`{$EDGE_SCHEME}{$ADMIN_ADDRESS:admin.localhost}`), and a Caddy site address with an explicit port is a *listener*: the
    // console then bound the host port inside the container, where nothing publishes it, and a request to admin.localhost on
    // :80 matched no site block - an empty page, no sign-in form, and every e2e job red at helpers/console.ts:87. It stays
    // exactly what master sets, portless. ADMIN_URL is the api's and the browser's and keeps the run's port: it is the passkey
    // relying-party id and origin (platform-auth.passkey.ts:29-30), the invite link (platform-auth.service.ts:397), the tenant
    // host list (tenant-hosts.ts:45) and the admin CORS origin (security.middleware.ts:99).
    ADMIN_ADDRESS: 'http://admin.localhost',
    ADMIN_URL: adminUrl,
    PLATFORM_JWT_SECRET: randomSecret(48),
    // Audit 2026-10-19 (AUD-08): a range wider than /2 is refused; the browser reaches the API through the web container
    // from the Docker network, so the private ranges (and loopback) are the whole of it.
    PLATFORM_ALLOWED_IPS: '10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 127.0.0.0/8 ::1/128 fc00::/7',
    PLATFORM_MASTER_KEY_FILE: '/run/secrets/platform-master-key.json',
    PLATFORM_MASTER_KEY_ID: 'k1',
    MAX_JSON_BODY: '1mb',
    RATE_LIMIT_SIGNIN: '100000',
    RATE_LIMIT_FORGOT: '100000',
    RATE_LIMIT_RESET: '100000',
    RATE_LIMIT_REFRESH: '100000',
    RATE_LIMIT_API: '10000000',

    MINIO_ROOT_USER: MINIO_USER,
    MINIO_ROOT_PASSWORD: MINIO_PASSWORD,

    DEV_QUICK_LOGIN: 'false',
    CACHE_BYPASS: 'false',
  };
  writeEnvFile(stackEnv);

  // Debugging one project against the stack (and the data) a full run left behind: `E2E_KEEP_STACK=true` on that run, then
  // `E2E_REUSE_STACK=true E2E_KEEP_STACK=true npx playwright test --project=<name> --no-deps`. Never for a gate run.
  if (process.env.E2E_REUSE_STACK === 'true' && fs.existsSync(bootstrapInfoPath)) {
    await phase('reuse the running stack', waitForReady);
    console.log('E2E_REUSE_STACK=true - reusing the running clinic-e2e stack and its data.');
    return;
  }
  // A fresh database/storage every run — the critical path and its audit-log assertions need deterministic state.
  await phase('reset the stack', () => compose(['down', '-v', '--remove-orphans'], { allowFailure: true }));
  // `migrate` and `api` share one image (the `x-api-image` anchor in compose.yaml) — building both via `up
  // --build` races two builders tagging the same name at once (buildx: "image … already exists"). Building
  // `api` once first avoids the race; `web`'s build is independent.
  await phase('build the images', () => buildImages(['build', 'api', 'web']));
  const upArgs = ['up', '-d', 'postgres', 'redis', 'minio', 'mailpit', 'migrate', 'api', 'web'];
  let activePort = webPort;
  const firstUp = await phase('start the stack', () => composeUp(upArgs));
  if (!firstUp.ok) {
    if (!/address already in use/i.test(firstUp.output)) throw new Error(`docker compose ${upArgs.join(' ')} failed:\n${firstUp.output}`);
    // #40: the reserved port was taken between its release and docker's bind, or another run was handed the same one. One
    // retry with a fresh port self-corrects that window; a second collision is a real squatter and is left to fail.
    const retry = await reserveAnotherPort();
    const abandonedPort = activePort;
    activePort = retry.webPort;
    stackEnv.CLIENT_URL = retry.baseUrl;
    stackEnv.CORS_ORIGINS = retry.baseUrl;
    // #40: ADMIN_ADDRESS is deliberately not reassigned - it carries no port (see the note where it is first set), so the retry
    // cannot change it. ADMIN_URL follows the port, because that is the value the api and the browser use.
    stackEnv.ADMIN_URL = retry.adminUrl;
    stackEnv.E2E_WEB_PORT = String(retry.webPort);
    // The warning names the port this run gave up as well as the one it took: "re-reserved 41234" on its own cannot
    // reconstruct what happened to the address every other line of the log is about. It is printed before the rewrite so the
    // rewrite is the last thing that happens before the second `up` - no reader is handed a file that is on its way to
    // another port, and if the process dies in between, the line explaining why is already in the log.
    console.warn(
      `the stack could not bind the host port this run reserved (${abandonedPort}): address already in use; re-reserved ` +
        `${retry.webPort} and retrying once - the published address for this run is now ${retry.baseUrl}, was ` +
        `http://localhost:${abandonedPort}`,
    );
    writeEnvFile(stackEnv);
    compose(upArgs);
  }

  // #40: the reservation above is only worth anything if the mapping landed, so read it back from the daemon rather than
  // trusting that compose substituted the variable. `docker compose port web 80` answers `127.0.0.1:<host port>`.
  const published = execFileSync('docker', ['compose', ...COMPOSE_ARGS, 'port', 'web', '80'], {
    encoding: 'utf8',
    timeout: 60_000,
    killSignal: 'SIGKILL',
  }).trim();
  const publishedPort = Number(published.split(':').pop());
  if (publishedPort !== activePort) {
    throw new Error(
      `the stack published web's :80 on ${published || '(nothing)'}, but this run reserved ${activePort} - the containers ` +
        `are not on the port the specs and the e-mail links are built for (compose.e2e.yaml's ports: !override)`,
    );
  }

  // The bucket must exist before the api's own readiness check (which probes storage) can ever pass.
  await phase('create the storage bucket', ensureBucket);
  await phase('wait for /health/ready', waitForReady);
  const info = await phase('bootstrap the first organisation', async () => bootstrap());
  // 079 (#153): the offline way back in, run where it will be run. This execs `bootstrap.js --set-password` in the api container, so the lookup
  // happens as `clinic_app` against `users` with row-level security on - the only place the difference between the test role and the clinic's role
  // can be seen. It signs in with the new password and not the old one, then puts the password back so the specs keep the one they were given.
  //
  // **A sign-in in this product is not "a 200 with a token"**, and a lane has to say up front which of the two it is doing: a privileged Owner with no
  // factor enrolled gets a `factor_setup` challenge instead of a session, so nothing in this harness can open the Owner's session at all. This phase
  // therefore proves the reset (the new password signs in, the old one does not) as the clinic's own role; the sessions a reset ends are proved in
  // `tests/cli/bootstrap.test.ts`, and enrolment itself is proved on a machine with no Redis by the Windows lane.
  await phase("reset the Owner's password the offline way", async () => verifyOfflineReset(info));
  // A specialty's starter content (the dental drug catalogue, services, catalogue entries) is seeded at API boot for the organisations that
  // exist then, and when the console assigns a specialty - not by the bootstrap CLI. The API booted before the bootstrap, so restart it once
  // and the prescriptions journey finds its drugs however the specs are ordered or run in isolation.
  await phase('restart the api after bootstrap', async () => {
    compose(['restart', 'api']);
    await waitForReady();
  });

  fs.mkdirSync(path.dirname(bootstrapInfoPath), { recursive: true });
  fs.writeFileSync(bootstrapInfoPath, JSON.stringify(info, null, 2), 'utf8');
  // No pre-baked storageState: the critical path signs in as its own first step (the session's HttpOnly cookie
  // cannot be written from Node anyway — only a real sign-in through the browser sets it).
  if (fs.existsSync(authStatePath)) fs.rmSync(authStatePath);
  // 044: a fresh stack has no second factors yet.
  if (fs.existsSync(factorStatePath)) fs.rmSync(factorStatePath);
  if (fs.existsSync(operatorStatePath)) fs.rmSync(operatorStatePath);
}
