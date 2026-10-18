import request from 'supertest';
import app from '../../src/app';
import * as patientService from '../../src/modules/patient/patient.service';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { captureLogs, LogCapture } from '../setup/log-capture';

/** `finish` fires as the last byte leaves; give the listener a turn before reading the capture. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** 029 US2 (R11, FR-013): one access line per request with the route pattern; one error line per 500, nothing echoed. */
describe('access and error lines (R11, FR-013)', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  let capture: LogCapture;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const patient = await prisma.patient.create({
      data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_number: 'P-0001', first_name: 'Sara', last_name: 'Ali', phone: '+966501234567', gender: 'female' },
    });
    patientId = patient.id;
  });
  afterAll(disconnectDb);
  beforeEach(() => {
    capture = captureLogs();
  });
  afterEach(() => {
    capture.restore();
    jest.restoreAllMocks();
  });

  it('writes one http.request line with method, route pattern, status, ms, bytes, ip and the actor', async () => {
    const res = await request(app).get(`/api/v1/patients/${patientId}?q=Sara`).set(bearer(token));
    expect(res.status).toBe(200);
    await settle();
    const lines = capture.events('http.request');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'info',
      method: 'GET',
      route: '/api/v1/patients/:id',
      status: 200,
      reference: res.headers['x-request-id'],
      user_id: ctx.userId,
      organization_id: ctx.organizationId,
    });
    expect(typeof lines[0].ms).toBe('number');
    expect(typeof lines[0].bytes).toBe('number');
    expect(lines[0]).toHaveProperty('ip');
    expect(capture.text()).not.toContain('Sara');
    expect(capture.text()).not.toContain(patientId);
  });

  it('normalises identifiers in a route that matched no handler', async () => {
    await request(app).get(`/api/v1/no-such/${patientId}/thing/12345`).set(bearer(token));
    await settle();
    expect(capture.events('http.request')[0]).toMatchObject({ route: '/api/v1/no-such/:id/thing/:id', status: 404 });
  });

  it('writes no API line for the health checks', async () => {
    await request(app).get('/health');
    await request(app).get('/health/ready');
    await settle();
    expect(capture.events('http.request')).toHaveLength(0);
  });

  it('writes exactly one http.error line for a 500 — no body, query or headers — and the access line', async () => {
    jest.spyOn(patientService, 'getPatientById').mockRejectedValue(new Error('boom\nwith Sara +966501234567'));
    const res = await request(app)
      .get(`/api/v1/patients/${patientId}?phone=0501234567`)
      .set(bearer(token))
      .set('Cookie', 'clinic_rt=secret-cookie-value');
    expect(res.status).toBe(500);
    await settle();
    const errors = capture.events('http.error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ level: 'error', method: 'GET', route: '/api/v1/patients/:id', status: 500, error_class: 'Error', error_message: 'boom', reference: res.body.reference });
    for (const key of ['body', 'query', 'headers', 'path']) expect(errors[0]).not.toHaveProperty(key);
    expect(capture.events('http.request').filter((l) => l.status === 500)).toHaveLength(1);
    const text = capture.text();
    for (const leak of ['Sara', '966501234567', '0501234567', 'secret-cookie-value', token]) expect(text).not.toContain(leak);
  });
});
