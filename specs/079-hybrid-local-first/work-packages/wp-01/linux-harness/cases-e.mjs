/**
 * POC-009: treatment recorded on an encounter, then completion, then the two transitions that must be refused.
 *
 * The manual run hardcoded one encounter id from the 2026-12-16 database. This reads the encounter POC-007 created in
 * this run and signs in as the person who created it, because the encounter belongs to that provider.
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
  requireFixture,
  readFixture,
} from './lib.mjs';

async function runCase() {
  const owner = (await signIn('owner')).token;
  const encounterId = requireFixture('encounter-id.txt', 'POC-007 creates the encounter');
  const actor = readFixture('encounter-actor.txt') ?? 'doctor2';
  const clinician = actor === 'owner' ? owner : (await signIn(actor)).token;

  const services = await call('GET', '/api/v1/services?take=3', { token: owner });
  const service = itemsOf(services)[0] ?? null;

  // #1014: a write to a record that already exists names the version it was read at, and the route refuses one that names nothing with 428. This
  // case wrote the details without a version and passed until that guard landed, so it was proving a path a screen cannot take: the screen reads
  // the visit, takes its `updated_at`, and sends it back (`client/src/pages/Encounter.tsx`). The case does the same, and the version-less attempt
  // below keeps the guard's own refusal in the record instead of leaving it to be discovered by the next person to read the route.
  const before = await call('GET', `/api/v1/encounters/${encounterId}`, { token: clinician });
  const version = dataOf(before)?.updated_at ?? null;
  const unversioned = await call('PUT', `/api/v1/encounters/${encounterId}`, {
    token: clinician,
    body: { clinical_notes: 'Synthetic proof: a clinical write that names no version.' },
  });
  const details = await call('PUT', `/api/v1/encounters/${encounterId}`, {
    token: clinician,
    body: { clinical_notes: 'Synthetic proof: clinical details recorded for POC-009.', expected_updated_at: version },
  });
  const diagnosis = await call('POST', `/api/v1/encounters/${encounterId}/diagnoses`, {
    token: clinician,
    body: { kind: 'diagnosis', name: 'Synthetic caries proof finding', type: 'primary', certainty: 'confirmed' },
  });
  const diagnosisId = dataOf(diagnosis)?.id ?? dataOf(diagnosis)?.diagnosis?.id ?? null;
  const procedureBody = { service_id: service?.id ?? null, quantity: 1, unit_price: 150, diagnosis_id: diagnosisId };
  const procedure = await call('POST', `/api/v1/encounters/${encounterId}/procedures`, { token: clinician, body: procedureBody });
  const procedures = await call('GET', `/api/v1/encounters/${encounterId}/procedures`, { token: clinician });
  const complete = await call('POST', `/api/v1/encounters/${encounterId}/complete`, { token: clinician, body: {} });
  const completeAgain = await call('POST', `/api/v1/encounters/${encounterId}/complete`, { token: clinician, body: {} });
  const procedureAfter = await call('POST', `/api/v1/encounters/${encounterId}/procedures`, { token: clinician, body: procedureBody });
  const after = await call('GET', `/api/v1/encounters/${encounterId}`, { token: clinician });
  const state = dataOf(after)?.status ?? null;
  const listed = itemsOf(procedures);
  saveArtifact('POC-009', 'encounter.json', { diagnosis: diagnosis.json, procedure: procedure.json, procedures: procedures.json, after: after.json });

  return caseResult({
    id: 'POC-009',
    status: 'pass',
    assertions: [
      assertion('the encounter reads with the version the screen sends back', typeof version === 'string' && version !== '', 'an updated_at', version),
      assertion('a clinical write that names no version is refused', unversioned.status === 428, 428, unversioned.status),
      assertion('the clinical details are recorded', details.status < 300, '2xx', details.status),
      assertion('the diagnosis is recorded', !!diagnosisId, 'a diagnosis id', diagnosisId),
      assertion('the billable procedure is accepted', procedure.status < 300, '2xx', procedure.status),
      assertion('the procedure is listed on the encounter', listed.length >= 1, 'at least one', listed.length),
      assertion('the encounter completes', complete.status < 300, '2xx', complete.status),
      assertion('a second completion is refused', completeAgain.status >= 400, '4xx', completeAgain.status),
      assertion('a procedure on a completed encounter is refused', procedureAfter.status >= 400, '4xx', procedureAfter.status),
      assertion('the encounter reads as completed', ['completed', 'closed'].includes(state), 'completed', state),
    ],
    facts: {
      encounter_id: encounterId,
      signed_in_as: actor,
      service_id: service?.id ?? null,
      diagnosis_id: diagnosisId,
      procedure_id: dataOf(procedure)?.id ?? null,
      procedures_listed: listed.map((p) => ({ id: p.id, name: p.name ?? p.service_name ?? null, price: p.unit_price ?? null, diagnosis_id: p.diagnosis_id ?? null })),
      clinical_details: { status: details.status, error: errorOf(details) },
      complete: { status: complete.status, error: errorOf(complete) },
      complete_again: { status: completeAgain.status, error: errorOf(completeAgain) },
      procedure_after_completion: { status: procedureAfter.status, error: errorOf(procedureAfter) },
      encounter_state: state,
    },
  });
}

// The driver iterates what a module returns, one result per case. This module holds one case, so it returns it in a
// list like the modules that hold several - returning the bare result made the driver report the module as a non-case
// error ("(intermediate value) is not iterable") and lose the case's own result with it.
export default async function run() {
  return [await runCase()];
}
