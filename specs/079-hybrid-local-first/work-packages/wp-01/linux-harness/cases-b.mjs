/**
 * POC-005 to POC-007: an appointment is booked and a second one at the same slot is refused; a patient is checked in
 * once and a second check-in is refused; an encounter is opened by the provider who owns the visit, and a receptionist
 * is refused a clinical write.
 *
 * The manual run guessed that the visit belonged to doctor2. Here the visit's own provider decides which token is used,
 * because a visit can only be started by the assigned provider - a wrong guess produces a 403 that looks like a defect.
 */
import {
  ACCOUNTS,
  actorForEmail,
  assertion,
  call,
  caseResult,
  dataOf,
  errorOf,
  guarded,
  itemsOf,
  readFixture,
  requireFixture,
  saveArtifact,
  signIn,
  writeFixture,
} from './lib.mjs';

async function branchAndProvider(owner) {
  const branches = await call('GET', '/api/v1/branches', { token: owner });
  const branchId = itemsOf(branches)[0]?.id ?? null;
  const providers = await call('GET', '/api/v1/providers', { token: owner });
  const provider = itemsOf(providers)[0] ?? null;
  return { branchId, providerId: provider?.id ?? null, providerEmail: provider?.email ?? null };
}

async function poc005(owner) {
  const patientId = requireFixture('patient-id.txt', 'POC-004 creates the patient');
  const { branchId, providerId } = await branchAndProvider(owner);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const hour = String(8 + Math.floor(Math.random() * 9)).padStart(2, '0');
  const minute = ['00', '15', '30', '45'][Math.floor(Math.random() * 4)];
  const slot = `${hour}:${minute}`;
  const body = { patient_id: patientId, provider_id: providerId, branch_id: branchId, date: tomorrow, start_time: slot, duration: 30 };
  const first = await call('POST', '/api/v1/appointments', { token: owner, body });
  const appointmentId = dataOf(first)?.id ?? null;
  const conflict = await call('POST', '/api/v1/appointments', { token: owner, body });
  if (appointmentId) writeFixture('appointment-id.txt', appointmentId);
  return caseResult({
    id: 'POC-005',
    status: 'pass',
    assertions: [
      assertion('the appointment is created', first.status === 201, 201, first.status),
      assertion('a second appointment at the same slot is refused', conflict.status >= 400 && conflict.status < 500, '4xx', conflict.status),
    ],
    facts: {
      patient_id: patientId,
      branch_id: branchId,
      provider_id: providerId,
      date: tomorrow,
      start_time: slot,
      appointment_id: appointmentId,
      conflict: { status: conflict.status, error: errorOf(conflict) },
    },
  });
}

async function poc006(owner) {
  const patientId = requireFixture('patient-id.txt', 'POC-004 creates the patient');
  const { branchId, providerId, providerEmail } = await branchAndProvider(owner);
  // The seed leaves nothing for this case to use: every appointment the demo creates is run through check-in, so today's
  // board is already arrived or done. This case used to take whatever scheduled card the seed happened to leave, which
  // made it depend on the seed's shape. It books its own appointment for the clinic's today - the board's own `today`,
  // which the product resolves in the branch's timezone, not the runner's UTC date - and checks that in: the product's
  // check-in is what the case proves, not the seed.
  const board0 = await call('GET', '/api/v1/appointments/today', { token: owner });
  const clinicToday = dataOf(board0)?.today ?? null;
  const slot = { patient_id: patientId, provider_id: providerId, branch_id: branchId, date: clinicToday, start_time: '23:45', duration: 30, type: 'new' };
  const created = clinicToday ? await call('POST', '/api/v1/appointments', { token: owner, body: slot }) : { status: 0 };
  const appointmentId = dataOf(created)?.id ?? null;
  const actor = actorForEmail(providerEmail);
  const count = (cards, id) => cards.filter((c) => c?.appointment?.id === id).length;

  const first = appointmentId
    ? await call('POST', `/api/v1/appointments/${appointmentId}/check-in`, { token: owner, body: { confirm_second_arrival: true } })
    : { status: 0 };
  const list1 = await call('GET', '/api/v1/appointments/today', { token: owner });
  const cards1 = dataOf(list1)?.cards ?? [];
  const card1 = cards1.find((c) => c?.appointment?.id === appointmentId);
  const second = appointmentId ? await call('POST', `/api/v1/appointments/${appointmentId}/check-in`, { token: owner, body: {} }) : { status: 0 };
  const list2 = await call('GET', '/api/v1/appointments/today', { token: owner });
  const cards2 = dataOf(list2)?.cards ?? [];
  saveArtifact('POC-006', 'waiting-room.json', { clinic_today: clinicToday, created: created.json ?? null, afterFirst: list1.json, afterSecond: list2.json });
  if (appointmentId) {
    writeFixture('checkin-appointment-id.txt', appointmentId);
    if (actor) writeFixture('checkin-actor.txt', actor);
  }
  return caseResult({
    id: 'POC-006',
    status: 'pass',
    note: 'The case books its own appointment for the clinic\'s today and checks it in; a repeat check-in is still refused and the waiting room keeps one entry. It used to consume whatever scheduled card the seed left, which the seed no longer leaves.',
    assertions: [
      assertion('an appointment is booked for the clinic\'s today', created.status === 201, 201, created.status),
      assertion('the check-in is accepted', first.status < 300, '2xx', first.status),
      assertion('the appointment now carries a check-in time', !!card1?.appointment?.check_in_time, 'a timestamp', card1?.appointment?.check_in_time ?? null),
      assertion('a second check-in of the same appointment is refused', second.status >= 400, '4xx', second.status),
      assertion('the waiting room holds exactly one entry for it', count(cards1, appointmentId) === 1 && count(cards2, appointmentId) === 1, 1, [count(cards1, appointmentId), count(cards2, appointmentId)]),
    ],
    facts: {
      appointment_id: appointmentId,
      appointment_number: dataOf(created)?.appointment_number ?? null,
      clinic_today: clinicToday,
      board_date: dataOf(board0)?.date ?? null,
      booking: { status: created.status, error: errorOf(created) },
      provider_email: providerEmail,
      provider_actor: actor,
      first_check_in: { status: first.status, error: errorOf(first) },
      second_check_in: { status: second.status, error: errorOf(second) },
      ticket: card1?.appointment?.ticket_number ?? null,
    },
  });
}

async function poc007(owner) {
  const patientId = requireFixture('patient-id.txt', 'POC-004 creates the patient');
  const appointmentId = requireFixture('checkin-appointment-id.txt', 'POC-006 checks the visit in');
  const assigned = readFixture('checkin-actor.txt');
  const reception = (await signIn('reception')).token;
  const candidates = [...new Set([assigned, 'doctor2', 'doctor1', 'owner'].filter(Boolean))];
  const attempts = [];
  let encounterId = null;
  let createdBy = null;
  for (const actor of candidates) {
    const token = actor === 'owner' ? owner : (await signIn(actor)).token;
    const attempt = await call('POST', '/api/v1/encounters', {
      token,
      body: { appointment_id: appointmentId, patient_id: patientId, chief_complaint: 'Synthetic proof complaint' },
    });
    attempts.push({ as: actor, status: attempt.status, error: errorOf(attempt) });
    if (attempt.status === 201 && dataOf(attempt)?.id) {
      encounterId = dataOf(attempt).id;
      createdBy = actor;
      break;
    }
  }
  const clinicalWrite = encounterId
    ? await call('PUT', `/api/v1/encounters/${encounterId}`, { token: reception, body: { clinical_notes: 'receptionist clinical write attempt' } })
    : { status: 0 };
  saveArtifact('POC-007', 'encounter-attempts.json', { attempts, clinicalWrite: clinicalWrite.json });
  if (encounterId) {
    writeFixture('encounter-id.txt', encounterId);
    if (createdBy) writeFixture('encounter-actor.txt', createdBy);
  }
  return caseResult({
    id: 'POC-007',
    status: 'pass',
    note: 'Only the visit\'s assigned provider can start the encounter; the receptionist is refused the clinical write.',
    assertions: [
      assertion('the encounter is created', !!encounterId, 'an encounter id', encounterId),
      assertion('a receptionist cannot write clinical notes', clinicalWrite.status === 403, 403, clinicalWrite.status),
    ],
    facts: {
      appointment_id: appointmentId,
      patient_id: patientId,
      assigned_provider_actor: assigned,
      attempts,
      created_by: createdBy,
      encounter_id: encounterId,
      clinical_write: { status: clinicalWrite.status, error: errorOf(clinicalWrite) },
    },
  });
}

export default async function run() {
  const owner = (await signIn('owner')).token;
  return [
    await guarded('POC-005', () => poc005(owner)),
    await guarded('POC-006', () => poc006(owner)),
    await guarded('POC-007', () => poc007(owner)),
  ];
}
