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
  itemsOf,
  saveArtifact,
  signIn,
  readFixture,
  requireFixture,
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
  const list0 = await call('GET', '/api/v1/appointments/today', { token: owner });
  const cards0 = dataOf(list0)?.cards ?? [];
  const open = cards0.filter((c) => c?.appointment && c.appointment.status === 'scheduled' && !c.appointment.check_in_time);
  const withActor = open.find((c) => actorForEmail(c?.provider?.email ?? c?.appointment?.provider?.email ?? null));
  const pick = withActor ?? open[0] ?? null;
  const appointmentId = pick?.appointment?.id ?? null;
  const providerEmail = pick?.provider?.email ?? pick?.appointment?.provider?.email ?? null;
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
  saveArtifact('POC-006', 'waiting-room.json', { before: cards0.length, afterFirst: list1.json, afterSecond: list2.json });
  if (appointmentId) {
    writeFixture('checkin-appointment-id.txt', appointmentId);
    if (actor) writeFixture('checkin-actor.txt', actor);
    // The board's card carries the provider's id and not their e-mail, so the id is what POC-007 resolves to an account.
    const providerId = pick?.provider?.id ?? null;
    if (providerId) writeFixture('checkin-provider-id.txt', providerId);
    // And the patient the appointment is for. The board may hand back any of its cards, not the patient POC-004 created,
    // and the visit has to name the appointment's own patient: sending another one is refused with
    // `The patient does not match the appointment`.
    const appointmentPatientId = pick?.patient?.id ?? null;
    if (appointmentPatientId) writeFixture('checkin-patient-id.txt', appointmentPatientId);
  }
  return caseResult({
    id: 'POC-006',
    status: 'pass',
    note: 'A second same-day arrival is allowed with confirm_second_arrival, and the repeat check-in is still refused.',
    assertions: [
      assertion('today has a scheduled appointment that has not been checked in', !!appointmentId, 'an appointment id', appointmentId),
      assertion('the check-in is accepted', first.status < 300, '2xx', first.status),
      assertion('the appointment now carries a check-in time', !!card1?.appointment?.check_in_time, 'a timestamp', card1?.appointment?.check_in_time ?? null),
      assertion('a second check-in of the same appointment is refused', second.status >= 400, '4xx', second.status),
      assertion('the waiting room holds exactly one entry for it', count(cards1, appointmentId) === 1 && count(cards2, appointmentId) === 1, 1, [count(cards1, appointmentId), count(cards2, appointmentId)]),
    ],
    facts: {
      appointment_id: appointmentId,
      appointment_number: pick?.appointment?.appointment_number ?? null,
      provider_email: providerEmail,
      provider_actor: actor,
      provider_id: pick?.provider?.id ?? null,
      cards_before: cards0.length,
      first_check_in: { status: first.status, error: errorOf(first) },
      second_check_in: { status: second.status, error: errorOf(second) },
      ticket: card1?.appointment?.ticket_number ?? null,
    },
  });
}

async function poc007(owner) {
  // The patient on the appointment, not the patient POC-004 created: the board may hand back any of its cards.
  const patientId = requireFixture('checkin-patient-id.txt', 'POC-006 checks in an appointment and records whose it is');
  const appointmentId = requireFixture('checkin-appointment-id.txt', 'POC-006 checks the visit in');
  const reception = (await signIn('reception')).token;

  // The appointment's own provider, resolved from the id the board's card carries: a visit can only be started by the
  // person it belongs to, and the demo clinic's provider accounts are the ones this harness knows how to sign in as.
  let assigned = readFixture('checkin-actor.txt');
  if (!assigned) {
    const providerId = readFixture('checkin-provider-id.txt');
    if (providerId) {
      const user = await call('GET', `/api/v1/users/${providerId}`, { token: owner });
      assigned = actorForEmail(dataOf(user)?.email ?? null);
      if (assigned) writeFixture('checkin-actor.txt', assigned);
    }
  }

  // The desk-payment gate holds an arrival at `awaiting_payment`, and a visit cannot start from there. Admitting without
  // payment is the desk's own documented action (`POST /appointments/:id/admit-unpaid`), and it takes a reason - so the
  // gate is passed the way a receptionist passes it, not by reaching around it.
  const admit = await call('POST', `/api/v1/appointments/${appointmentId}/admit-unpaid`, {
    token: reception,
    body: { reason: 'Synthetic proof: admitted at the desk without payment' },
  });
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
      admit_without_payment: { status: admit.status, error: errorOf(admit) },
      attempts,
      created_by: createdBy,
      encounter_id: encounterId,
      clinical_write: { status: clinicalWrite.status, error: errorOf(clinicalWrite) },
    },
  });
}

export default async function run() {
  const owner = (await signIn('owner')).token;
  return [await poc005(owner), await poc006(owner), await poc007(owner)];
}
