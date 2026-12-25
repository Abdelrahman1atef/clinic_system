/**
 * POC-008: a dental chart change is visible to a second client.
 *
 * The manual run wrote the chart's tooth status and a surface condition, then read the chart back as the owner and as a
 * second clinician and compared the two signatures. That comparison is the assertion.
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
} from './lib.mjs';

const signature = (tooth) =>
  JSON.stringify({
    status: tooth?.status ?? null,
    conditions: (tooth?.conditions ?? []).map((c) => [c.condition ?? c.type ?? null, c.severity ?? null, c.surfaces ?? null]),
  });

async function runCase() {
  const owner = (await signIn('owner')).token;
  const second = await signIn('doctor2');
  const patientId = requireFixture('patient-id.txt', 'POC-004 creates the patient');

  let chart = await call('GET', `/api/v1/patients/${patientId}/dental-chart`, { token: owner });
  if (chart.status === 404) chart = await call('POST', `/api/v1/patients/${patientId}/dental-chart`, { token: owner, body: {} });
  const chartId = dataOf(chart)?.id ?? null;
  const teethBefore = chartId ? await call('GET', `/api/v1/dental-charts/${chartId}/teeth`, { token: owner }) : { status: 0 };
  const teeth = itemsOf(teethBefore);
  const target = teeth.find((t) => t.status === 'present') ?? teeth[1] ?? teeth[0] ?? null;

  const statusChange = target?.id ? await call('PUT', `/api/v1/teeth/${target.id}`, { token: owner, body: { status: 'implant' } }) : { status: 0 };
  const condition = target?.id
    ? await call('POST', `/api/v1/teeth/${target.id}/conditions`, {
        token: owner,
        body: { condition: 'caries', severity: 'moderate', surfaces: ['O', 'M'] },
      })
    : { status: 0 };

  const ownerReread = chartId ? await call('GET', `/api/v1/dental-charts/${chartId}/teeth`, { token: owner }) : { status: 0 };
  const secondReread = chartId ? await call('GET', `/api/v1/dental-charts/${chartId}/teeth`, { token: second.token }) : { status: 0 };
  const pick = (response) => itemsOf(response).find((t) => t.id === target?.id) ?? null;
  const a = pick(ownerReread);
  const b = pick(secondReread);
  saveArtifact('POC-008', 'chart.json', { teethBefore: teethBefore.json, ownerReread: ownerReread.json, secondReread: secondReread.json });

  return caseResult({
    id: 'POC-008',
    status: 'pass',
    assertions: [
      assertion('the patient has a dental chart', !!chartId, 'a chart id', chartId),
      assertion('the tooth status change is accepted', statusChange.status === 200, 200, statusChange.status),
      assertion('the surface condition is accepted', condition.status < 300, '2xx', condition.status),
      assertion('the owner reads the new status back', a?.status === 'implant', 'implant', a?.status ?? null),
      assertion('the second client reads the same signature', !!a && !!b && signature(a) === signature(b), signature(a), signature(b)),
      assertion('the condition is on the tooth', /caries/.test(signature(a)), 'caries present', signature(a)),
    ],
    facts: {
      chart_id: chartId,
      tooth_id: target?.id ?? null,
      tooth_number: target?.tooth_number ?? target?.number ?? null,
      teeth_count: teeth.length,
      status_change: { status: statusChange.status, error: errorOf(statusChange) },
      condition: { status: condition.status, error: errorOf(condition) },
      owner_signature: signature(a),
      second_client_signature: signature(b),
      second_client: 'doctor2',
    },
  });
}

// The driver iterates what a module returns, one result per case. This module holds one case, so it returns it in a
// list like the modules that hold several - returning the bare result made the driver report the module as a non-case
// error ("(intermediate value) is not iterable") and lose the case's own result with it.
export default async function run() {
  return [await runCase()];
}
