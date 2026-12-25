/**
 * POC-001 to POC-004: the stack answers, the owner gets in with the password alone, two staff sessions stay independent,
 * and a patient can be registered and found again.
 *
 * These four run first because they leave the fixtures the rest of the run uses: the owner's token and the patient id.
 */
import {
  ACCOUNTS,
  DEMO_PASSWORD,
  WEB_ORIGIN,
  assertion,
  call,
  caseResult,
  dataOf,
  errorOf,
  guarded,
  itemsOf,
  part,
  saveArtifact,
  signIn,
  writeFixture,
} from './lib.mjs';

async function poc001() {
  const ready = await call('GET', '/health/ready');
  const plain = await call('GET', '/health');
  const failing = dataOf(ready)?.failing ?? ready.json?.failing ?? [];
  saveArtifact('POC-001', 'health.json', { ready: ready.json, plain: plain.json });
  return caseResult({
    id: 'POC-001',
    status: 'partial',
    note:
      'The API half is asserted here. This harness starts the API only, so no queue consumer is running and the worker ' +
      'half of the case is not_run - it is neither passed nor failed on Linux.',
    parts: [
      part('api', ready.status === 200 ? 'pass' : 'fail', `GET /health/ready answered ${ready.status}`),
      part('worker', 'not_run', 'no worker process is started by this job'),
    ],
    assertions: [
      assertion('GET /health/ready answers 200', ready.status === 200, 200, ready.status),
      assertion(
        'readiness names no failing dependency (database, redis, storage)',
        Array.isArray(failing) && failing.length === 0,
        [],
        failing,
      ),
      assertion('GET /health answers 200', plain.status === 200, 200, plain.status),
    ],
    facts: { ready_body: ready.json, plain_body: plain.json },
  });
}

async function poc002() {
  const badPassword = await call('POST', '/api/v1/auth/login', {
    body: { email: ACCOUNTS.owner, password: 'wrong-password-000' },
  });
  const login = await call('POST', '/api/v1/auth/login', { body: { email: ACCOUNTS.owner, password: DEMO_PASSWORD } });
  const payload = dataOf(login) ?? {};
  const token = payload.token ?? null;
  const challenge = payload.challenge ?? null;
  const mfa = payload.user?.capabilities?.mfa ?? null;
  // The factor's routes are still mounted (#694 deleted nothing, so the reversal is one line): what has to hold now is that the
  // one that used to open a session cannot mint a token without the challenge nothing hands out any more.
  const factorWithoutChallenge = await call('POST', '/api/v1/auth/factor/verify', { body: { code: '000000' } });
  const storedFactor = token ? await call('GET', '/api/v1/users/me/factor', { token }) : { status: null, json: null };
  const storedFactorBody = dataOf(storedFactor) ?? null;
  const noChallengeError = errorOf(factorWithoutChallenge);
  const noChallengeFields = Array.isArray(noChallengeError) ? noChallengeError.map((e) => e?.field ?? null) : [];
  const session = await signIn('owner', { force: true });
  const status = await call('GET', '/api/v1/auth/status', { token: session.token });
  return caseResult({
    id: 'POC-002',
    status: 'pass',
    note:
      'What this case used to prove: that a password alone issues no token and asks for an authenticator step. The second factor ' +
      'is off on every profile by the owner\'s decision of 24 December (#694, console half #702), so it asserts what replaced ' +
      'that: the password alone opens the session, the payload says no factor is asked for, and the factor routes that remain ' +
      'cannot issue a token on their own. The second factor was also doing two jobs its name did not mention - clearing the ' +
      'failure counter and moving last_login_at - and neither is driven here, because locking the demo owner would lock the rest ' +
      'of the run out; they are asserted in the unit cases instead (auth/attempt-burst, platform-auth).',
    assertions: [
      assertion('a wrong password answers 401', badPassword.status === 401, 401, badPassword.status),
      assertion('a wrong password issues no token', !dataOf(badPassword)?.token, false, !!dataOf(badPassword)?.token),
      assertion(
        'the right password answers 200 and issues a token',
        login.status === 200 && !!token,
        '200 and a token',
        { status: login.status, token_issued: !!token },
      ),
      assertion('the right password asks for no authenticator step', challenge === null, null, challenge),
      assertion(
        'the payload says the second factor is off for this installation',
        mfa === false,
        false,
        mfa,
      ),
      assertion('the token the password alone produced is accepted by a protected read', status.status === 200, 200, status.status),
      // A refusal, not a crash: the route is stopped by validation before any factor logic when the challenge token is
      // missing, which is why the answer is a 4xx and not the 401 an unauthenticated call would give. The range is the
      // assertion - a 500 must read as a failure rather than as a refusal - and the field the refusal names is recorded
      // in facts rather than asserted, so a change of validation shape does not fail the case for the wrong reason.
      assertion(
        'a factor code with no challenge token is refused and issues no token',
        factorWithoutChallenge.status >= 400 && factorWithoutChallenge.status < 500 && !dataOf(factorWithoutChallenge)?.token,
        '4xx and no token',
        { status: factorWithoutChallenge.status, fields: noChallengeFields, token_issued: !!dataOf(factorWithoutChallenge)?.token },
      ),
      // `GET /users/me/factor` answers 200 for any signed-in user - enrolled, absent or deleted - so the status code is no
      // assertion about a factor at all: the body is. Nothing is enrolled on this seed and no profile asks for a factor
      // (#694), so `enrolled` and `required` are false and a factor that does not exist has no recovery codes. Each field
      // can only hold that one value here, which is why they are asserted by value instead of being left in facts.
      assertion('no factor is enrolled for the owner', storedFactorBody?.enrolled === false, false, storedFactorBody?.enrolled ?? null),
      assertion('no profile asks the owner for a factor', storedFactorBody?.required === false, false, storedFactorBody?.required ?? null),
      assertion('a factor that is not enrolled has no recovery codes', storedFactorBody?.recovery_codes_left === 0, 0, storedFactorBody?.recovery_codes_left ?? null),
    ],
    facts: {
      owner_email: ACCOUNTS.owner,
      challenge,
      capabilities_mfa: mfa,
      stored_factor: storedFactorBody,
      wrong_password: { status: badPassword.status, error: errorOf(badPassword) },
      factor_code_without_challenge: { status: factorWithoutChallenge.status, error: errorOf(factorWithoutChallenge) },
      sign_in_steps: session.steps,
      session_after: { status: status.status, user: dataOf(status)?.user?.email ?? null },
    },
  });
}

async function poc003() {
  const reception = await signIn('reception');
  const clinician = await signIn('doctor1');
  const before = await call('GET', '/api/v1/auth/status', { token: reception.token });
  const browserHeaders = { origin: WEB_ORIGIN, 'x-requested-with': 'clinic-web', cookie: reception.cookie ?? '' };
  const logout = await call('POST', '/api/v1/auth/logout', { token: reception.token, headers: browserHeaders, body: {} });
  const afterReception = await call('GET', '/api/v1/auth/status', { token: reception.token });
  const refreshAfter = await call('POST', '/api/v1/auth/refresh', { headers: browserHeaders, body: {} });
  const afterClinician = await call('GET', '/api/v1/auth/status', { token: clinician.token });
  const clinicianRead = await call('GET', '/api/v1/patients?take=1', { token: clinician.token });
  return caseResult({
    id: 'POC-003',
    status: 'pass',
    note:
      'The access token the receptionist already held is recorded in facts rather than asserted: it is not revoked ' +
      'before it expires, which is the documented design. What the case asserts is that the refresh cookie stops ' +
      'working and that the clinician is untouched.',
    assertions: [
      assertion('the receptionist session is valid before logout', before.status === 200, 200, before.status),
      assertion('logout is accepted', logout.status < 300, '2xx', logout.status),
      assertion('the refresh cookie is refused after logout', refreshAfter.status === 401, 401, refreshAfter.status),
      assertion('the clinician session is unaffected by the other logout', afterClinician.status === 200, 200, afterClinician.status),
      assertion('the clinician still reads a protected resource', clinicianRead.status === 200, 200, clinicianRead.status),
    ],
    facts: {
      reception: { steps: reception.steps, status_before: before.status, access_token_after_logout: afterReception.status },
      clinician: { steps: clinician.steps, status_after_other_logout: afterClinician.status, read: clinicianRead.status },
    },
  });
}

async function poc004() {
  const owner = (await signIn('owner')).token;
  const stamp = Date.now().toString().slice(-6);
  const branches = await call('GET', '/api/v1/branches', { token: owner });
  const branchId = itemsOf(branches)[0]?.id ?? null;
  const create = await call('POST', '/api/v1/patients', {
    token: owner,
    body: {
      first_name: 'Synthetic',
      last_name: `Proof${stamp}`,
      first_name_ar: 'سينثيتك',
      last_name_ar: `إثبات${stamp}`,
      date_of_birth: '1990-04-12T00:00:00.000Z',
      gender: 'male',
      phone: `+9665${stamp}00`,
      branch_id: branchId,
    },
  });
  const patientId = dataOf(create)?.id ?? null;
  const searchTerm = `Proof${stamp}`;
  let search = await call('GET', `/api/v1/patients/search?q=${encodeURIComponent(searchTerm)}`, { token: owner });
  if (search.status >= 400) search = await call('GET', `/api/v1/patients/search?search=${encodeURIComponent(searchTerm)}`, { token: owner });
  if (search.status >= 400) search = await call('GET', `/api/v1/patients?search=${encodeURIComponent(searchTerm)}&take=10`, { token: owner });
  const matches = itemsOf(search).filter((p) => p.id === patientId);
  // The row's file number is `patient_number` - the column the search summary selects (patient.repository.ts). This case read
  // `file_number`, which no endpoint has ever returned on this row: the dispatch of 25 December is what found it, because the
  // case before it had been failing since the second factor went and the driver stops at the first failure.
  const fileNumber = matches[0]?.patient_number ?? null;
  const reread = patientId ? await call('GET', `/api/v1/patients/${patientId}`, { token: owner }) : { status: 0 };
  saveArtifact('POC-004', 'patient-create.json', { create: create.json, search: search.json, reread: reread.json });
  if (patientId) writeFixture('patient-id.txt', patientId);
  return caseResult({
    id: 'POC-004',
    status: 'pass',
    assertions: [
      assertion('the patient is created', create.status === 201, 201, create.status),
      assertion('the search finds exactly the patient that was created', matches.length === 1, 1, matches.length),
      assertion('the row carries a file number', typeof fileNumber === 'string' && fileNumber.length > 0, 'a file number', fileNumber),
      assertion('a reread returns the Arabic first name', !!dataOf(reread)?.first_name_ar, 'a value', dataOf(reread)?.first_name_ar ?? null),
    ],
    facts: {
      branch_id: branchId,
      patient_id: patientId,
      file_number: fileNumber,
      search_term: searchTerm,
      search_status: search.status,
      arabic_name: dataOf(reread)?.first_name_ar ?? null,
    },
  });
}

export default async function run() {
  return [
    await guarded('POC-001', poc001),
    await guarded('POC-002', poc002),
    await guarded('POC-003', poc003),
    await guarded('POC-004', poc004),
  ];
}
