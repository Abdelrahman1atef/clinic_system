/**
 * POC-001 to POC-004: the stack answers, the owner gets in with a second factor, two staff sessions stay independent,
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
  const challenge = dataOf(login)?.challenge ?? null;
  const challengeToken = dataOf(login)?.challenge_token ?? null;
  const badCode = await call('POST', '/api/v1/auth/factor/verify', {
    body: { challenge_token: challengeToken, code: '000000' },
  });
  const session = await signIn('owner', { force: true });
  const status = await call('GET', '/api/v1/auth/status', { token: session.token });
  return caseResult({
    id: 'POC-002',
    status: 'pass',
    note:
      'On a database where the owner has not enrolled yet, the first sign-in is an enrolment (challenge "factor_setup") ' +
      'rather than a code challenge; the assertions hold either way - a password alone issues no token.',
    assertions: [
      assertion('a wrong password answers 401', badPassword.status === 401, 401, badPassword.status),
      assertion('a wrong password issues no token', !dataOf(badPassword)?.token, false, !!dataOf(badPassword)?.token),
      assertion(
        'the right password answers 200 and issues no token',
        login.status === 200 && !dataOf(login)?.token,
        '200 and no token',
        { status: login.status, token_issued: !!dataOf(login)?.token },
      ),
      assertion(
        'the right password asks for an authenticator step',
        challenge === 'code' || challenge === 'factor_setup',
        'code',
        challenge,
      ),
      assertion(
        'a wrong authenticator code issues no token',
        badCode.status >= 400 && !dataOf(badCode)?.token,
        '4xx and no token',
        { status: badCode.status, token_issued: !!dataOf(badCode)?.token },
      ),
      assertion('the right code issues a token a protected read accepts', status.status === 200, 200, status.status),
    ],
    facts: {
      owner_email: ACCOUNTS.owner,
      challenge,
      wrong_password: { status: badPassword.status, error: errorOf(badPassword) },
      wrong_code: { status: badCode.status, error: errorOf(badCode) },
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
  // The product calls it `patient_number` - `data-request.service.ts` maps it to `patient_file_number` for a data
  // request - and `patientRepository.search` selects every scalar column, so the search row carries it. The harness read
  // `file_number`, which no row has: the assertion failed on a field name, not on a missing file number.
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
  return [await poc001(), await poc002(), await poc003(), await poc004()];
}
