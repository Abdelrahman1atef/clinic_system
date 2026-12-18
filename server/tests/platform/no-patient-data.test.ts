import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { computeFor, parseDay } from '../../src/modules/usage/usage.service';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp } from '../setup/platform';
import { PLATFORM_ROUTES, UNKNOWN } from './routes.fixture';

/**
 * 027 T056 (FR-031, SC-004, MVP v1.22 §25 P1): no platform answer carries patient or clinical data. A clinic is seeded
 * with distinctive sentinel values in every kind of patient-side field; every platform GET (with that clinic's id) is
 * called as an owner, and neither the sentinels nor the names of the patient-side fields appear in any answer, CSV or
 * platform audit entry.
 */
const SENTINELS = {
  patientFirst: 'Zxqfirstname',
  patientLast: 'Zxqlastname',
  patientAr: 'زكفورتي',
  phone: '+966599887766',
  email: 'zxq.patient@example.test',
  nationalId: '1098765432',
  address: 'Zxq Street 12',
  medicalNotes: 'Zxq notes about penicillin allergy',
  chiefComplaint: 'Zxq toothache lower left',
  clinicalNotes: 'Zxq root canal planned',
  documentName: 'zxq-xray-scan.pdf',
  messageBody: 'Zxq your appointment is tomorrow',
  appointmentNote: 'Zxq patient is nervous',
};

/** Field names that exist only on the patient side of the data model. */
const PATIENT_SIDE_KEYS = [
  'national_id', 'medical_notes', 'allergies', 'chronic_conditions', 'current_medications', 'chief_complaint', 'clinical_notes', 'examination_notes',
  'file_name', 'body', 'diagnosis', 'procedure', 'date_of_birth', 'blood_type', 'emergency_contact',
];

let clinicId: string;

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Sentinel Clinic', slug: 'sentinel' } });
  clinicId = organization.id;
  const branch = await prisma.branch.create({ data: { organization_id: clinicId, name: 'Main', code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(clinicId);
  const staff = await prisma.user.create({
    data: {
      organization_id: clinicId, branch_id: branch.id, email: 'owner@sentinel.test', password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'Olga',
      last_name: 'Owner', is_provider: true, user_roles: { create: [{ role_id: roles.owner }] }, last_login_at: new Date('2026-10-09T10:00:00Z'),
    },
  });
  const patient = await prisma.patient.create({
    data: {
      branch_id: branch.id, patient_number: 'P-ZXQ', first_name: SENTINELS.patientFirst, last_name: SENTINELS.patientLast, first_name_ar: SENTINELS.patientAr,
      phone: SENTINELS.phone, email: SENTINELS.email, national_id: SENTINELS.nationalId, address: SENTINELS.address, medical_notes: SENTINELS.medicalNotes,
      gender: 'female', date_of_birth: new Date('1990-05-05'), allergies: ['penicillin'],
    },
  });
  const appointment = await prisma.appointment.create({
    data: {
      branch_id: branch.id, patient_id: patient.id, provider_id: staff.id, appointment_number: 'A-ZXQ', date: parseDay('2026-10-10')!, start_time: '09:00', end_time: '09:30',
      duration: 30, created_by: staff.id, notes: SENTINELS.appointmentNote,
    },
  });
  await prisma.encounter.create({
    data: {
      branch_id: branch.id, patient_id: patient.id, provider_id: staff.id, appointment_id: appointment.id, encounter_number: 'E-ZXQ', encounter_date: new Date('2026-10-10T09:00:00Z'), created_by: staff.id,
      chief_complaint: SENTINELS.chiefComplaint, clinical_notes: SENTINELS.clinicalNotes,
    },
  });
  await prisma.document.create({
    data: {
      branch_id: branch.id, patient_id: patient.id, uploaded_by: staff.id, file_name: SENTINELS.documentName, file_path: 'k/zxq', file_size: 4096,
      mime_type: 'application/pdf', category: 'report',
    },
  });
  await prisma.message.create({
    data: { branch_id: branch.id, patient_id: patient.id, template_type: 'general', channel: 'whatsapp', recipient: SENTINELS.phone, body: SENTINELS.messageBody, status: 'sent' },
  });
  await computeFor(clinicId, parseDay('2026-10-10')!);
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('platform answers hold no patient data', () => {
  it('calls every platform read with the seeded clinic and finds no sentinel and no patient-side field name', async () => {
    const session = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
    await stepUp(app, session);
    const reads = PLATFORM_ROUTES.filter((r) => r.method === 'get' && !r.path.startsWith('/auth') && !r.path.startsWith('/admins'));
    expect(reads.length).toBeGreaterThanOrEqual(10);
    // 028 T107: every read the commerce-and-growth stories added is in the sweep.
    for (const path of ['/plans', '/modules', '/leads', '/specialties', '/specialty-demand', '/funnel', '/announcements', '/settings', '/feature-flags']) {
      expect({ path, covered: reads.some((r) => r.path === path || r.path.startsWith(`${path}?`)) }).toEqual({ path, covered: true });
    }
    expect(reads.some((r) => /\/tenants\/.+\/(features|limits)/.test(r.path))).toBe(true);

    const answers: string[] = [];
    for (const route of reads) {
      const path = route.path.replace(UNKNOWN, clinicId);
      const res = await request(app).get(`${PLATFORM_API}${path}`).set(platformBearer(session.token));
      expect({ route: route.path, ok: res.status < 500 }).toEqual({ route: route.path, ok: true });
      answers.push(res.text);
    }
    await settle();
    const audit = JSON.stringify(await prisma.platformAuditLog.findMany());
    const everything = [...answers, audit].join('\n');

    for (const [name, value] of Object.entries(SENTINELS)) expect({ sentinel: name, found: everything.includes(value) }).toEqual({ sentinel: name, found: false });
    for (const key of PATIENT_SIDE_KEYS) expect({ field: key, found: new RegExp(`"${key}"\\s*:`).test(everything) }).toEqual({ field: key, found: false });
  });

  it('shows only what the console is meant to: staff metadata and counts', async () => {
    const session = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
    const staff = await request(app).get(`${PLATFORM_API}/tenants/${clinicId}/staff`).set(platformBearer(session.token));
    expect(staff.body.data.items[0]).toMatchObject({ name: 'Olga Owner', email: 'owner@sentinel.test' });
    const usage = await request(app).get(`${PLATFORM_API}/tenants/${clinicId}/usage?from=2026-10-10&to=2026-10-10`).set(platformBearer(session.token));
    expect(usage.body.data.items[0]).toMatchObject({ patients: 1, documents: 1, messages_whatsapp: 0, storage_bytes: 4096 });
    const detail = await request(app).get(`${PLATFORM_API}/tenants/${clinicId}`).set(platformBearer(session.token));
    expect(Object.keys(detail.body.data.tenant).sort()).toEqual(
      [
        'active_users', 'branches', 'country', 'created_at', 'currency', 'email', 'id', 'last_activity_at', 'locale', 'messages_month', 'name', 'name_ar', 'owners',
        'patients', 'phone', 'slug', 'status', 'status_changed_at', 'status_cause', 'trial_ends_at', 'trial_days_left', 'plan', 'plan_history', 'specialties', 'storage_bytes', 'timezone', 'type',
      ].sort()
    );
  });

  it('the clinic-wide figures are counts, never lists of people', async () => {
    const session = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
    const list = await request(app).get(`${PLATFORM_API}/tenants`).set(platformBearer(session.token));
    const row = list.body.data.items[0];
    expect(typeof row.patients).toBe('number');
    expect(typeof row.active_users).toBe('number');
    expect(Array.isArray(row.patients)).toBe(false);
  });
});
