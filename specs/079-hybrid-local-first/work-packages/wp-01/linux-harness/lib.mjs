/**
 * Shared plumbing for the Linux half of the WP-01 acceptance run.
 *
 * The 2026-12-16 manual run kept its state in /tmp/poc and hardcoded one encounter id; every path here comes from
 * RUN_DIR and every id comes from a fixture written earlier in the same run, so a run can be repeated on a fresh
 * machine with nothing left over from the last one.
 *
 * The result object is the PowerShell runner's (`runner/lib/common.ps1` New-CaseResult), field for field, so a Windows
 * run and a Linux run can be compared case by case instead of by eye. The rules it enforces are the runner's too: a
 * pass has to rest on an assertion, a partial needs a passing assertion and a part marked not_run, and a failed
 * assertion turns a pass or a partial into a fail.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const BASE = (process.env.API_BASE ?? 'http://127.0.0.1:5000').replace(/\/+$/, '');
export const RUN_DIR = process.env.RUN_DIR ?? path.resolve('poc-evidence');
export const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'WalkDemo2026!x';
export const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://localhost:5173';

const FIXTURES = path.join(RUN_DIR, 'fixtures');
fs.mkdirSync(FIXTURES, { recursive: true });

/** The demo clinic's staff. `npm run` seeds them: see the README. */
export const ACCOUNTS = {
  owner: 'owner@demo.clinic.test',
  reception: 'reception@demo.clinic.test',
  doctor1: 'doctor1@demo.clinic.test',
  doctor2: 'doctor2@demo.clinic.test',
};

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- fixtures: the chain between cases ---------------------------------------------------------------

export const fixturePath = (name) => path.join(FIXTURES, name);

export const readFixture = (name) => {
  try {
    const value = fs.readFileSync(fixturePath(name), 'utf8').trim();
    return value === '' ? null : value;
  } catch {
    return null;
  }
};

export const writeFixture = (name, value) => fs.writeFileSync(fixturePath(name), String(value));

export const readJsonFixture = (name) => {
  const raw = readFixture(name);
  return raw ? JSON.parse(raw) : null;
};

export const writeJsonFixture = (name, value) => fs.writeFileSync(fixturePath(name), JSON.stringify(value, null, 2));

export const requireFixture = (name, why) => {
  const value = readFixture(name);
  if (!value) throw new Error(`fixture ${name} is missing (${why}); the case that writes it has to run first`);
  return value;
};

// ---- the API ----------------------------------------------------------------------------------------

export async function call(method, urlPath, { token, body, headers: extra, timeoutMs = 15000 } = {}) {
  const headers = { ...(extra ?? {}) };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(BASE + urlPath, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text: text.slice(0, 600), setCookie: res.headers.getSetCookie?.() ?? [] };
}

export const dataOf = (response) => response?.json?.data ?? null;

/** The list a response carries, whichever of the three shapes this API uses for one. */
export const itemsOf = (response) => {
  const data = dataOf(response);
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(response?.json?.items)) return response.json.items;
  return [];
};

export const errorOf = (response) => response?.json?.error ?? response?.json?.message ?? null;

export async function waitForReady(timeoutMs = 120000) {
  const startedAt = Date.now();
  let last = null;
  while (Date.now() - startedAt < timeoutMs) {
    try {
      last = await call('GET', '/health/ready', { timeoutMs: 3000 });
      if (last.status === 200) return { ok: true, status: 200, waitedMs: Date.now() - startedAt };
    } catch (err) {
      last = { status: 0, text: String(err) };
    }
    await sleep(2000);
  }
  return { ok: false, status: last?.status ?? 0, text: last?.text ?? null };
}

// ---- sign-in: TOTP, with the secret kept in the run's own fixtures -----------------------------------

export function totp(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.replace(/=+$/, '').toUpperCase()) {
    const index = alphabet.indexOf(ch);
    if (index < 0) continue;
    bits += index.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  const key = Uint8Array.from(bytes);
  const counter = Math.floor(Date.now() / 30000);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter % 2 ** 32, 4);
  const digest = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = digest[digest.length - 1] & 0xf;
  const code =
    (((digest[offset] & 0x7f) << 24) |
      (digest[offset + 1] << 16) |
      (digest[offset + 2] << 8) |
      digest[offset + 3]) %
    1000000;
  return String(code).padStart(6, '0');
}

const usedWindow = new Map();

/**
 * A code, never the same one twice inside its 30-second window: the API refuses a code reused inside the window it was
 * issued for, so a second sign-in as the same person waits for the next window instead of being refused.
 */
async function codeFor(actor, secret) {
  const window = Math.floor(Date.now() / 30000);
  if (usedWindow.get(actor) === window) {
    const ms = Date.now() % 30000;
    await sleep(30000 - ms + 500);
  }
  usedWindow.set(actor, Math.floor(Date.now() / 30000));
  return totp(secret);
}

const tokens = new Map();

/**
 * Signs in as one of the demo clinic's staff and returns the token, the session cookie, and the steps taken.
 *
 * Since #694 the password alone opens the session, and the first branch below is the whole of a normal run. The factor branches
 * after it are the reversal path - `SECOND_FACTOR = true` in platform-auth.constants.ts and the clinic's profile switch - and they
 * are kept because the product keeps its factor code for the same reason: putting it back is a constant, not a rewrite.
 */
export async function signIn(actor, { force = false } = {}) {
  const email = ACCOUNTS[actor] ?? actor;
  if (!force && tokens.has(actor)) return { token: tokens.get(actor), cookie: null, steps: [{ step: 'cached', status: 200 }] };
  const steps = [];
  const login = await call('POST', '/api/v1/auth/login', { body: { email, password: DEMO_PASSWORD } });
  const cookie = (login.setCookie ?? []).map((c) => c.split(';')[0]).join('; ');
  steps.push({ step: 'login', status: login.status, challenge: dataOf(login)?.challenge ?? null });
  if (login.status !== 200) throw new Error(`sign-in as ${actor} answered ${login.status}: ${login.text}`);
  if (dataOf(login)?.token) {
    tokens.set(actor, dataOf(login).token);
    return { token: dataOf(login).token, cookie, steps };
  }
  const challenge = dataOf(login)?.challenge ?? null;
  const challengeToken = dataOf(login)?.challenge_token ?? null;
  let secret = readFixture(`${actor}.secret`);
  if (challenge === 'factor_setup') {
    const setup = await call('POST', '/api/v1/auth/factor/setup', { body: { challenge_token: challengeToken } });
    const data = dataOf(setup) ?? {};
    secret =
      data.secret ??
      data.manual_entry_key ??
      data.manualEntryKey ??
      (JSON.stringify(data).match(/[A-Z2-7]{16,}/) ?? [])[0] ??
      null;
    steps.push({ step: 'factor_setup', status: setup.status, got_secret: !!secret });
    if (!secret) throw new Error(`factor enrolment for ${actor} returned no secret: ${setup.text}`);
    writeFixture(`${actor}.secret`, secret);
    const confirm = await call('POST', '/api/v1/auth/factor/confirm', {
      body: { challenge_token: challengeToken, code: await codeFor(actor, secret) },
    });
    steps.push({ step: 'factor_confirm', status: confirm.status });
    const token = dataOf(confirm)?.token ?? null;
    if (!token) throw new Error(`factor confirmation for ${actor} issued no token: ${confirm.text}`);
    tokens.set(actor, token);
    return { token, cookie, steps };
  }
  if (!secret) throw new Error(`${actor} needs an authenticator code and no secret is on record (fixtures/${actor}.secret)`);
  const verify = await call('POST', '/api/v1/auth/factor/verify', {
    body: { challenge_token: challengeToken, code: await codeFor(actor, secret) },
  });
  steps.push({ step: 'factor_verify', status: verify.status });
  const token = dataOf(verify)?.token ?? null;
  if (!token) throw new Error(`factor verification for ${actor} issued no token: ${verify.text}`);
  tokens.set(actor, token);
  return { token, cookie, steps };
}

export const tokenFor = async (actor) => (await signIn(actor)).token;

/** The actor key for an address, so a provider id can be turned into the token that owns it. */
export const actorForEmail = (email) => {
  if (!email) return null;
  const found = Object.entries(ACCOUNTS).find(([, address]) => address === email);
  return found ? found[0] : null;
};

// ---- results: the PowerShell runner's shape ---------------------------------------------------------

export const assertion = (name, ok, expected = null, actual = null) => ({ name, ok: ok === true, expected, actual });

export const part = (name, status, note = null) => ({ name, status, note });

export function caseResult({ id, status, note = '', parts = [], assertions = [], facts = {} }) {
  const failed = assertions.filter((a) => a.ok === false);
  let settled = status;
  if ((settled === 'pass' || settled === 'partial') && failed.length > 0) settled = 'fail';
  if (settled === 'pass' && assertions.length === 0) {
    throw new Error(`case ${id} asked for a pass with no assertions: a pass has to rest on something it checked`);
  }
  if (settled === 'partial') {
    const passed = assertions.filter((a) => a.ok === true).length;
    const notRun = parts.filter((p) => p.status === 'not_run').length;
    if (passed === 0 || notRun === 0) {
      throw new Error(
        `case ${id} asked for a partial without evidence: it needs a passing assertion and a not_run part, got ${passed} and ${notRun}`,
      );
    }
  }
  return { case: id, status: settled, note, parts, assertions, facts, at: new Date().toISOString() };
}

/**
 * Runs one case so that a throw lands as *that* case's own inconclusive result instead of aborting the module. A module
 * that returns several cases shares one `run()`, so an unguarded throw used to lose every case in it - the reader then
 * saw only "wrote no result file" for cases that never ran.
 */
export async function guarded(id, run) {
  try {
    return await run();
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    return caseResult({ id, status: 'inconclusive', note: `the case threw before it could assert: ${message}`, facts: { error: message } });
  }
}

/** Writes `cases/<ID>/result.json` under RUN_DIR and prints one line, the way the runner prints one line per case. */
export function writeCase(result) {
  const dir = path.join(RUN_DIR, 'cases', result.case);
  fs.mkdirSync(path.join(dir, 'artifacts'), { recursive: true });
  const written = { ...result, evidence_dir: dir };
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(written, null, 2));
  const firstFailure = written.assertions.find((a) => !a.ok);
  const tail = firstFailure
    ? ` - ${firstFailure.name}: expected ${JSON.stringify(firstFailure.expected)}, got ${JSON.stringify(firstFailure.actual)}`
    : '';
  console.log(`${written.case} ${written.status.toUpperCase()}${tail}`);
  return written;
}

/** Keeps a response body next to the case that used it. */
export function saveArtifact(caseId, name, value) {
  const dir = path.join(RUN_DIR, 'cases', caseId, 'artifacts');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}
