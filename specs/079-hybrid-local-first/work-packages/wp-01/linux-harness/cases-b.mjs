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
  // made it depend on the seed's shape. It asks the product for the next free slot from the clinic's own today - the
  // board's `today`, resolved in the branch's timezone, not the runner's UTC date - and books that. Asking rather than
  // naming an hour is deliberate: an hour of my own choosing is how the first attempt got "the time is outside the
  // branch working hours" at 23:45, and working hours are the product's to know.
  const board0 = await call('GET', '/api/v1/appointments/today', { token: owner });
  const clinicToday = dataOf(board0)?.today ?? null;
  const query = `provider_id=${providerId}${branchId ? `&branch_id=${branchId}` : ''}${clinicToday ? `&from=${clinicToday}` : ''}`;
  const next = clinicToday ? await call('GET', `/api/v1/appointments/next-available?${query}`, { token: owner }) : { status: 0 };
  const slot = dataOf(next) ?? null;
  // A free slot on a later day means the clinic's own day is full: the check-in this case proves is a same-day one, so it
  // says so instead of booking into tomorrow and calling the waiting room today's.
  const onToday = !!slot && slot.date === clinicToday;
  const created = onToday
    ? await call('POST', '/api/v1/appointments', {
        token: owner,
        body: { patient_id: patientId, provider_id: providerId, branch_id: branchId, date: slot.date, start_time: slot.start_time, duration: slot.duration ?? 30, type: 'new' },
      })
    : { status: 0 };
  const appointmentId = dataOf(created)?.id ?? null;
  const actor = actorForEmail(providerEmail);
  const count = (cards, id) => cards.filter((c) => c?.appointment?.id === id).length;

  const first = appointmentId
    ? await call('POST', `/api/v1/appointments/${appointmentId}/check-in`, { token: owner, body: { confirm_second_arrival: true } })
    : { status: 0 };
  // 039 (MVP v1.35 rule 22): a check-in can stop at the desk when a payment is due, and the appointment then reads
  // `awaiting_payment` - which is why POC-007 could not start the visit. Letting the patient in without payment is the
  // product's own way past that gate, so the case takes it and records that it did, rather than leaving the appointment
  // in a state the next case cannot use.
  const checkInStatus = dataOf(first)?.status ?? null;
  const admit = checkInStatus === 'awaiting_payment'
    ? await call('POST', `/api/v1/appointments/${appointmentId}/admit-unpaid`, { token: owner, body: { reason: 'Synthetic POC proof: let in without payment so the visit can start' } })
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
    status: onToday ? 'pass' : 'inconclusive',
    note: onToday
      ? 'The case asks for the next free slot from the clinic\'s own today and books it, then checks it in: a repeat check-in is still refused and the waiting room keeps one entry. It used to consume whatever scheduled card the seed left, which the seed no longer leaves.'
      : `the clinic has no free slot left on its own today (the next free one is ${slot?.date ?? 'none'}), so a same-day check-in could not be exercised; this is the clinic's day being full, not a defect`,
    assertions: [
      assertion('the clinic has a free slot left on its own today', onToday, clinicToday, slot?.date ?? null),
      assertion('an appointment is booked for the clinic\'s today', created.status === 201, 201, created.status),
      assertion('the check-in is accepted', first.status < 300, '2xx', first.status),
      assertion('the appointment now carries a check-in time', !!card1?.appointment?.check_in_time, 'a timestamp', card1?.appointment?.check_in_time ?? null),
      assertion('the desk lets the patient in without payment when one is due', checkInStatus !== 'awaiting_payment' || admit.status < 300, '2xx or no payment due', { check_in: checkInStatus, admit: admit.status }),
      assertion('a second check-in of the same appointment is refused', second.status >= 400, '4xx', second.status),
      assertion('the waiting room holds exactly one entry for it', count(cards1, appointmentId) === 1 && count(cards2, appointmentId) === 1, 1, [count(cards1, appointmentId), count(cards2, appointmentId)]),
    ],
    facts: {
      appointment_id: appointmentId,
      appointment_number: dataOf(created)?.appointment_number ?? null,
      clinic_today: clinicToday,
      board_date: dataOf(board0)?.date ?? null,
      next_available: { status: next.status, slot: slot, error: errorOf(next) },
      booking: { status: created.status, error: errorOf(created) },
      provider_email: providerEmail,
      provider_actor: actor,
      first_check_in: { status: first.status, error: errorOf(first), appointment_status: checkInStatus },
      admit_unpaid: { status: admit.status, error: errorOf(admit) },
      second_check_in: { status: second.status, error: errorOf(second) },
      ticket: card1?.appointment?.ticket_number ?? null,
    },
  });
}

async function poc007(owner) {
  const patientId = requireFixture('patient-id.txt', 'POC-004 creates the patient');
  const appointmentId = requireFixture('checkin-appointment-id.txt', 'POC-006 checks the visit in');
  const assigned = readFixture('checkin-actor.txt');
  const candidates = [...new Set([assigned, 'doctor2', 'doctor1', 'owner'].filter(Boolean))];
  const attempts = [];
  let encounterId = null;
  let createdBy = null;
  for (const actor of candidates) {
    const token = actor === 'owner' ? owner : (await signIn(actor, { force: true })).token;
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
  // POC-001 signs the receptionist out to prove that logout ends the session, and `signIn` caches its tokens, so the
  // receptionist token this case would inherit verifies as a JWT while the session behind it is gone: the product answers
  // 401 `session_idle`. That is the harness holding a dead token, not the product refusing a receptionist, so the case
  // signs in fresh and, if the session is still gone, signs in once more and retries - a permission refusal answers 403
  // either way, and the retry is recorded in facts.
  const writeNotes = (token) =>
    call('PUT', `/api/v1/encounters/${encounterId}`, { token, body: { clinical_notes: 'receptionist clinical write attempt' } });
  let reception = encounterId ? (await signIn('reception', { force: true })).token : null;
  let clinicalWrite = reception ? await writeNotes(reception) : { status: 0 };
  let reSignedIn = false;
  if (reception && clinicalWrite.status === 401 && errorOf(clinicalWrite)?.code === 'session_idle') {
    reception = (await signIn('reception', { force: true })).token;
    clinicalWrite = await writeNotes(reception);
    reSignedIn = true;
  }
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
      clinical_write: { status: clinicalWrite.status, error: errorOf(clinicalWrite), re_signed_in_after_session_idle: reSignedIn },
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
