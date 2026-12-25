/**
 * POC-015: two staff members edit the same patient at once, and one of them is refused.
 *
 * The manual run read the patient id out of an artifact the audit case had left in /tmp; this creates its own patient so
 * the case can run on its own. Which field carries the concurrency token is probed rather than assumed, and the probe is
 * recorded in facts.
 */
import {
  assertion,
  call,
  caseResult,
  dataOf,
  errorOf,
  itemsOf,
  saveArtifact,
  signIn,
} from './lib.mjs';

async function runCase() {
  const owner = (await signIn('owner')).token;
  const branches = await call('GET', '/api/v1/branches', { token: owner });
  const branchId = itemsOf(branches)[0]?.id ?? null;
  const stamp = Date.now().toString().slice(-6);
  const create = await call('POST', '/api/v1/patients', {
    token: owner,
    body: {
      first_name: 'Concurrent',
      last_name: `Proof${stamp}`,
      first_name_ar: 'تزامن',
      last_name_ar: `إثبات${stamp}`,
      date_of_birth: '1991-05-20T00:00:00.000Z',
      gender: 'female',
      phone: `+9664${stamp}00`,
      branch_id: branchId,
    },
  });
  const patientId = dataOf(create)?.id ?? null;
  if (!patientId) {
    return caseResult({
      id: 'POC-015',
      status: 'fail',
      assertions: [assertion('the patient is created', false, 'an id', create.status)],
      facts: { create: { status: create.status, error: errorOf(create) } },
    });
  }

  const first = await call('GET', `/api/v1/patients/${patientId}`, { token: owner });
  const initial = dataOf(first)?.updated_at ?? dataOf(first)?.updatedAt ?? null;

  // Which field the API honours as the concurrency token, decided by asking rather than by reading the route.
  const probes = [];
  let honouredField = null;
  for (const field of ['expected_updated_at', 'updated_at', 'expectedUpdatedAt', null]) {
    const body = { phone: `+96670${String(Date.now()).slice(-6)}` };
    if (field) body[field] = initial;
    const attempt = await call('PUT', `/api/v1/patients/${patientId}`, { token: owner, body });
    probes.push({ field, status: attempt.status, error: errorOf(attempt) });
    if (attempt.status < 300) {
      honouredField = field;
      break;
    }
  }

  const refreshed = await call('GET', `/api/v1/patients/${patientId}`, { token: owner });
  const fresh = dataOf(refreshed)?.updated_at ?? dataOf(refreshed)?.updatedAt ?? null;
  const staleBody = (phone) => (honouredField ? { phone, [honouredField]: fresh } : { phone });
  const [a, b] = await Promise.all([
    call('PUT', `/api/v1/patients/${patientId}`, { token: owner, body: staleBody('+966711000001') }),
    call('PUT', `/api/v1/patients/${patientId}`, { token: owner, body: staleBody('+966711000002') }),
  ]);
  const finalRead = await call('GET', `/api/v1/patients/${patientId}`, { token: owner });
  const finalPhone = dataOf(finalRead)?.phone ?? null;
  const accepted = [a, b].filter((r) => r.status < 300).length;
  saveArtifact('POC-015', 'concurrent-puts.json', { probes, a: a.json, b: b.json, final: finalRead.json });

  return caseResult({
    id: 'POC-015',
    status: 'pass',
    note: honouredField
      ? `the API honours ${honouredField} as the concurrency token`
      : 'no concurrency field was honoured, so both writes were sent without one',
    assertions: [
      assertion('exactly one of the two concurrent writes is accepted', accepted === 1, 1, accepted),
      assertion('the refused write is a 4xx', [a.status, b.status].some((s) => s >= 400 && s < 500), 'a 4xx', [a.status, b.status]),
    ],
    facts: {
      patient_id: patientId,
      initial_updated_at: initial,
      refreshed_updated_at: fresh,
      honoured_field: honouredField,
      field_probes: probes,
      concurrent: { a: a.status, b: b.status },
      final_phone: finalPhone,
    },
  });
}

// The driver iterates what a module returns, one result per case. This module holds one case, so it returns it in a
// list like the modules that hold several - returning the bare result made the driver report the module as a non-case
// error ("(intermediate value) is not iterable") and lose the case's own result with it.
export default async function run() {
  return [await runCase()];
}
