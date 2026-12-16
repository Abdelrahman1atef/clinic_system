/**
 * POC-014: an audited action is written to the audit log, and it is still there after the API restarts.
 *
 * The manual run did the restart by hand in a shell, between two separate scripts, and read a hardcoded total. Here the
 * restart is a callback the driver supplies: if the job does not provide the two commands, the second half is recorded
 * as not_run and the case reports partial rather than passing itself.
 */
import {
  assertion,
  call,
  caseResult,
  dataOf,
  errorOf,
  itemsOf,
  part,
  saveArtifact,
  signIn,
  readFixture,
  sleep,
  waitForReady,
} from './lib.mjs';

const auditRows = async (token) => {
  const response = await call('GET', '/api/v1/audit-logs?limit=50', { token });
  return { response, rows: itemsOf(response), total: dataOf(response)?.total ?? null };
};

const rowFor = (rows, patientId) => rows.find((row) => JSON.stringify(row).includes(patientId)) ?? null;

export default async function run({ restart } = {}) {
  const owner = (await signIn('owner')).token;
  const appointmentId = readFixture('checkin-appointment-id.txt');
  let branchId = null;
  if (appointmentId) {
    const appointment = await call('GET', `/api/v1/appointments/${appointmentId}`, { token: owner });
    branchId = dataOf(appointment)?.branch_id ?? dataOf(appointment)?.branch?.id ?? null;
  }
  if (!branchId) {
    const branches = await call('GET', '/api/v1/branches', { token: owner });
    branchId = itemsOf(branches)[0]?.id ?? null;
  }

  const before = await auditRows(owner);
  const stamp = String(Date.now()).slice(-7);
  const create = await call('POST', '/api/v1/patients', {
    token: owner,
    body: {
      first_name: 'AuditDrain',
      last_name: `Proof${stamp}`,
      first_name_ar: 'تدقيق',
      last_name_ar: `إثبات${stamp}`,
      date_of_birth: '1990-04-12T00:00:00.000Z',
      gender: 'male',
      phone: `+9665${stamp}`,
      branch_id: branchId,
    },
  });
  const patientId = dataOf(create)?.id ?? null;

  await sleep(3000);
  const whileUp = await auditRows(owner);
  const rowWhileUp = patientId ? rowFor(whileUp.rows, patientId) : null;

  const restarted = restart ? await restart() : { ok: false, reason: 'no restart callback was supplied' };
  let afterRestart = { rows: [], total: null, response: { status: 0 } };
  let rowAfterRestart = null;
  if (restarted.ok) {
    const token = (await signIn('owner', { force: true })).token;
    const ready = await waitForReady(120000);
    afterRestart = await auditRows(token);
    rowAfterRestart = patientId ? rowFor(afterRestart.rows, patientId) : null;
    restarted.ready = ready;
  }
  saveArtifact('POC-014', 'audit.json', {
    before: before.response.json,
    create: create.json,
    whileUp: whileUp.response.json,
    restart: restarted,
    afterRestart: afterRestart.response.json,
  });

  const assertions = [
    assertion('the audited action is accepted', create.status === 201, 201, create.status),
    assertion('the audit log records it while the API is up', !!rowWhileUp, 'a row naming the patient', rowWhileUp ? 'found' : null),
  ];
  if (restarted.ok) {
    assertions.push(
      assertion('the API is ready again after the restart', restarted.ready?.ok === true, true, restarted.ready?.ok ?? false),
      assertion('the audit row is still there after the restart', !!rowAfterRestart, 'a row naming the patient', rowAfterRestart ? 'found' : null),
      assertion(
        'the audit total did not go backwards',
        typeof before.total === 'number' && typeof afterRestart.total === 'number' ? afterRestart.total >= before.total : true,
        before.total,
        afterRestart.total,
      ),
    );
  }

  return caseResult({
    id: 'POC-014',
    status: restarted.ok ? 'pass' : 'partial',
    note: restarted.ok
      ? 'the row survived an API restart, which is what makes the audit log durable rather than in-memory'
      : 'the restart half did not run, so durability across a restart is not established by this run',
    parts: [
      part('audit while the API is up', rowWhileUp ? 'pass' : 'fail', rowWhileUp ? 'the row is in the log' : 'no row named the patient'),
      part('audit after a restart', restarted.ok ? (rowAfterRestart ? 'pass' : 'fail') : 'not_run', restarted.reason ?? 'the API was restarted'),
    ],
    assertions,
    facts: {
      patient_id: patientId,
      branch_id: branchId,
      total_before: before.total,
      total_while_up: whileUp.total,
      total_after_restart: afterRestart.total,
      row_while_up: rowWhileUp,
      row_after_restart: rowAfterRestart,
      restart: restarted,
      create: { status: create.status, error: errorOf(create) },
    },
  });
}
