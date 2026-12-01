import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { seedCycleContext, startVisit, today, dayFromToday, type CycleContext } from '../cycle/fixtures';

interface Doc {
  id: string;
  number: string;
  status: 'issued' | 'cancelled';
  kind: string;
  wording_confirmed: boolean;
  body_en: string | null;
  body_ar: string | null;
  patient_id_number: string | null;
  fixed_line: { en: string; ar: string };
  cancelled: { reason: string } | null;
  supersedes_id: string | null;
  superseded_by: { id: string } | null;
  issuer: { license_number: string };
  rest_template?: { id: string; country: string; layout: 'standard' | 'compact'; wording_en: string; wording_ar: string } | null;
}

const STATEMENT_EN = 'The patient attended with a painful lower molar; a filling was placed under local anaesthesia and the patient left in good condition.';
const STATEMENT_AR = 'حضر المريض بألم في ضرس سفلي، وتم وضع حشوة تحت التخدير الموضعي وغادر المريض بحالة جيدة.';

/**
 * v1.63.14 (MVP §29, §21 *Visit Documents*): the medical report (issued, numbered, signed, immutable), the review notice, the detailed doctor's report and the clinic's wording of them.
 * The sick leave is NOT built: no kind, no rest-days field, and every report prints the fixed line saying it is not a sick leave.
 */
describe('visit documents (§29)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const put = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).put(`/api/v1/${url}`).set(bearer(token)).send(body);
  const patient = async (label: string, extra: Record<string, unknown> = {}) => {
    seq += 1;
    return (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-VD-${seq}`, first_name: label, last_name: 'Patient', phone: `+96650001${String(seq).padStart(4, '0')}`, ...extra } })).id;
  };
  const visitOf = async (token = ctx.doctor.token, patientId?: string) => {
    const id = patientId ?? (await patient('Visit'));
    return (await startVisit(app, token, { patient_id: id, chief_complaint: 'Pain in a lower molar' })).id as string;
  };
  const issue = (token: string, encounterId: string, body: Record<string, unknown> = {}) =>
    post(token, `encounters/${encounterId}/visit-documents`, { kind: 'medical_report', body_en: STATEMENT_EN, ...body });
  const issued = async (encounterId: string, body: Record<string, unknown> = {}): Promise<Doc> => {
    const res = await issue(ctx.doctor.token, encounterId, body);
    expect(res.status).toBe(201);
    return res.body.data;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { license_number: 'LIC-DR-7', specialty: 'Endodontics' } });
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { license_number: 'CL-LIC-9', phone: '+966112345678' } });
  });
  afterAll(disconnectDb);

  describe('issuing a medical report', () => {
    it('needs a provider with a licence number, then issues in one step with a number, the signer and the rendered wording', async () => {
      const visit = await visitOf(ctx.otherDoctor.token);
      const noLicence = await issue(ctx.otherDoctor.token, visit);
      expect(noLicence.status).toBe(403);

      const encounterId = await visitOf(ctx.doctor.token, await patient('Samira', { national_id: '1012345678', first_name_ar: 'سميرة', last_name_ar: 'علي' }));
      const doc = await issued(encounterId, { body_ar: STATEMENT_AR });
      expect(doc.number).toBe(`MR-${today().slice(0, 4)}-00001`);
      expect(doc).toMatchObject({ kind: 'medical_report', status: 'issued', wording_confirmed: false, patient_id_number: '1012345678', cancelled: null, supersedes_id: null });
      expect(doc.issuer.license_number).toBe('LIC-DR-7');
      expect(doc.body_en).toContain('Samira Patient');
      expect(doc.body_en).toContain(STATEMENT_EN);
      expect(doc.body_ar).toContain('سميرة علي');
      expect(doc.body_ar).toContain(STATEMENT_AR);
      expect(doc.body_en).not.toContain('{{');
      // Never a sick leave: no leave field, and the fixed line is on every report in both languages.
      expect(doc).not.toHaveProperty('rest_days');
      expect(doc).not.toHaveProperty('rest_from');
      expect(doc.fixed_line.en).toMatch(/not a sick leave/i);
      expect(doc.fixed_line.ar).toContain('ليس إجازة مرضية');
      expect(JSON.stringify(doc)).not.toMatch(/verification|qr/i);
    });

    it('numbers the next report in sequence and a one-language statement is shown in both framings', async () => {
      const encounterId = await visitOf();
      const doc = await issued(encounterId, { body_en: undefined, body_ar: STATEMENT_AR });
      expect(doc.number).toMatch(/^MR-\d{4}-0000[2-9]$/);
      expect(doc.body_en).toContain(STATEMENT_AR); // the Arabic text stands in the English framing
    });

    it('copies only the issuer’s selected image and keeps it after removal', async () => {
      const url = '/api/v1/users/me/document-assets';
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWfQAAAAASUVORK5CYII=', 'base64');
      const save = (token: string, file: Buffer) => request(app).put(`${url}/signature`).set(bearer(token)).attach('file', file, 'signature.png');
      expect((await save(ctx.receptionist.token, png)).status).toBe(403);
      expect((await save(ctx.doctor.token, Buffer.from('invalid'))).status).toBe(422);
      expect((await save(ctx.doctor.token, png)).body.data).toEqual({ signature: true, stamp: false });
      expect((await request(app).get(url).set(bearer(ctx.otherDoctor.token))).body.data).toEqual({ signature: false, stamp: false });
      const visit = await visitOf();
      expect((await issue(ctx.doctor.token, visit, { use_stamp: true })).status).toBe(409);
      const issuedReport = await issue(ctx.doctor.token, visit, { use_signature: true });
      expect(issuedReport.status).toBe(201);
      const snapshot = { signature: `data:image/png;base64,${png.toString('base64')}`, stamp: null };
      expect(issuedReport.body.data.provider_assets).toEqual(snapshot);
      expect((await request(app).delete(`${url}/signature`).set(bearer(ctx.doctor.token))).status).toBe(200);
      expect((await get(ctx.doctor.token, `visit-documents/${issuedReport.body.data.id}`)).body.data.provider_assets).toEqual(snapshot);
      expect((await get(ctx.otherDoctor.token, `visit-documents/${issuedReport.body.data.id}`)).status).toBe(404);
      expect((await get(ctx.doctor.token, `encounters/${visit}/visit-documents`)).body.data.documents[0].provider_assets).toBeUndefined();
    });

    it('refuses the sick leave, a short or missing statement and unknown fields are never stored', async () => {
      const encounterId = await visitOf();
      expect((await issue(ctx.doctor.token, encounterId, { kind: 'sick_leave' })).status).toBe(422);
      expect((await issue(ctx.doctor.token, encounterId, { body_en: 'too short' })).status).toBe(422);
      expect((await post(ctx.doctor.token, `encounters/${encounterId}/visit-documents`, { kind: 'medical_report' })).status).toBe(422);
      const doc = await issued(encounterId, { rest_days: 5, rest_from: today() });
      expect(doc).not.toHaveProperty('rest_days');
      const row = await prisma.visitDocument.findUniqueOrThrow({ where: { id: doc.id } });
      expect(row).toMatchObject({ rest_start: null, rest_end: null, rest_letterhead: null });
    });

    it('only inside the window: a visit completed on an earlier day is closed (409), and a closed visit keeps its issued reports readable', async () => {
      const encounterId = await visitOf();
      const doc = await issued(encounterId);
      await prisma.encounter.update({ where: { id: encounterId }, data: { status: 'completed', encounter_date: new Date(`${dayFromToday(-1)}T00:00:00Z`), end_time: new Date(Date.now() - 36 * 3600 * 1000) } });
      const closed = await issue(ctx.doctor.token, encounterId);
      expect(closed.status).toBe(409);
      const list = await get(ctx.doctor.token, `encounters/${encounterId}/visit-documents`);
      expect(list.status).toBe(200);
      expect(list.body.data.window_open).toBe(false);
      expect(list.body.data.documents.map((d: Doc) => d.id)).toContain(doc.id);
    });

    it('who issues: the Doctor on their own visits, Owner and Admin on any visit; the Assistant and the Receptionist never', async () => {
      const own = await visitOf(ctx.doctor.token);
      const other = await visitOf(ctx.otherDoctor.token);
      expect((await issue(ctx.doctor.token, other)).status).toBe(404); // another doctor's visit
      expect((await issue(ctx.receptionist.token, own)).status).toBe(403);
      const assistant = await createUserWithRoles(app, ctx, ['assistant']);
      expect((await issue(assistant.token, own)).status).toBe(403);
      // The Owner is not a provider with a licence here: refused until they are.
      expect((await issue(ctx.ownerToken, own)).status).toBe(403);
      await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true, license_number: 'LIC-OWNER-1' } });
      expect((await issue(ctx.ownerToken, own)).status).toBe(201);
    });
  });

  it('issues a date-only country-specific rest recommendation and corrects it within the same kind', async () => {
    const encounterId = await visitOf(ctx.doctor.token, await patient('Rest', { national_id: '1012345678' }));
    const route = `encounters/${encounterId}/visit-documents`;
    const day = (await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } })).encounter_date.toISOString().slice(0, 10);
    const body = { kind: 'medical_rest_recommendation', rest_start: day, rest_end: day };
    const where = { id: ctx.organizationId };
    const organization = await prisma.organization.findUniqueOrThrow({ where });
    await prisma.organization.update({ where, data: { country: 'SA' } });
    try {
      expect((await get(ctx.doctor.token, route)).body.data).toMatchObject({
        rest_available: true, can_recommend_rest: true,
        rest_requirements: { treating_provider: true, provider_license: true, clinic_license: true },
      });
      expect((await post(ctx.doctor.token, route, body)).status).toBe(201);
      await prisma.visitDocument.deleteMany({ where: { encounter_id: encounterId } });
      await prisma.organization.update({ where, data: { country: 'EG' } });
      expect((await post(ctx.ownerToken, route, body)).status).toBe(403);
      expect((await post(ctx.doctor.token, route, { ...body, rest_end: '2026-02-30' })).status).toBe(400);
      expect((await post(ctx.doctor.token, route, { ...body, rest_start: '2000-01-01' })).status).toBe(400);
      const result = await post(ctx.doctor.token, route, body);
      expect(result.status).toBe(201);
      const doc = result.body.data;
      expect(doc).toMatchObject({ kind: body.kind, rest_start: day, rest_end: day, patient_id_number: null, body_en: null, body_ar: null });
      expect(doc.number).toMatch(/^RR-\d{4}-\d{5}$/);
      expect(doc.fixed_line.en).toContain('does not grant statutory sick leave');
      expect(doc.rest_template).toMatchObject({ country: 'EG', id: 'EG_MEDICAL_REST_RECOMMENDATION_V1', layout: 'standard' });
      const correction = await post(ctx.doctor.token, `visit-documents/${doc.id}/correct`, { reason: 'Update the recommendation' });
      expect(correction.status).toBe(200);
      expect(correction.body.data.cancelled).toMatchObject({ status: 'cancelled', rest_start: day, rest_end: day });
      expect((await issue(ctx.doctor.token, encounterId, { supersedes_id: doc.id })).status).toBe(409);
      const replacement = await post(ctx.doctor.token, route, { ...body, supersedes_id: doc.id });
      expect(replacement.status).toBe(201);
      expect(replacement.body.data.supersedes_id).toBe(doc.id);
    } finally {
      await prisma.organization.update({ where, data: { country: organization.country } });
    }
  });

  it('lets only the Owner select a matching clinic template and preserves the issued bilingual snapshot', async () => {
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { country: 'EG', visit_document_rest_template_id: 'EG_MEDICAL_REST_RECOMMENDATION_V1' } });
    const admin = await createUserWithRoles(app, ctx, ['admin']);
    const catalogPath = 'visit-document-templates/medical-rest-recommendation/catalog';
    const selectionPath = 'visit-document-templates/medical-rest-recommendation/selection';
    const initial = await get(ctx.ownerToken, catalogPath);
    expect(initial.status).toBe(200);
    expect(initial.body.data).toMatchObject({ country: 'EG', selected_id: 'EG_MEDICAL_REST_RECOMMENDATION_V1' });
    expect(initial.body.data.templates).toHaveLength(2);
    expect((await get(admin.token, catalogPath)).status).toBe(200);
    expect((await put(admin.token, selectionPath, { template_id: 'EG_MEDICAL_REST_PATIENT_COPY_V1' })).status).toBe(403);
    expect((await put(ctx.ownerToken, selectionPath, { template_id: 'SA_MEDICAL_REST_RECOMMENDATION_V1' })).status).toBe(400);
    const chosen = await put(ctx.ownerToken, selectionPath, { template_id: 'EG_MEDICAL_REST_PATIENT_COPY_V1' });
    expect(chosen.status).toBe(200);
    expect(chosen.body.data.selected_id).toBe('EG_MEDICAL_REST_PATIENT_COPY_V1');
    const selectionAudit = await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'visit_document_template', entity_id: ctx.organizationId, action: 'update' });
    expect(selectionAudit.changes).toMatchObject({ medical_rest_template: { before: 'EG_MEDICAL_REST_RECOMMENDATION_V1', after: 'EG_MEDICAL_REST_PATIENT_COPY_V1' } });

    const encounterId = await visitOf(ctx.doctor.token);
    const day = (await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } })).encounter_date.toISOString().slice(0, 10);
    const path = `encounters/${encounterId}/visit-documents`;
    const issuedDoc = await post(ctx.doctor.token, path, { kind: 'medical_rest_recommendation', rest_start: day, rest_end: day });
    expect(issuedDoc.status).toBe(201);
    expect(issuedDoc.body.data.rest_template).toMatchObject({
      id: 'EG_MEDICAL_REST_PATIENT_COPY_V1',
      country: 'EG',
      layout: 'compact',
      title_en: 'Egypt · Patient copy',
      wording_en: expect.stringContaining('patient copy'),
      disclaimer_en: expect.stringContaining('does not grant statutory sick leave'),
    });

    await put(ctx.ownerToken, selectionPath, { template_id: 'EG_MEDICAL_REST_RECOMMENDATION_V1' });
    const reprint = await get(ctx.doctor.token, `visit-documents/${issuedDoc.body.data.id}`);
    expect(reprint.body.data.rest_template).toEqual(issuedDoc.body.data.rest_template);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { country: org.country, visit_document_rest_template_id: org.visit_document_rest_template_id } });
  });

  describe('immutable once issued: cancel and correct', () => {
    it('cancels with a reason (it stays, marked) and never twice; a cancelled number is never reused', async () => {
      const encounterId = await visitOf();
      const doc = await issued(encounterId);
      expect((await post(ctx.doctor.token, `visit-documents/${doc.id}/cancel`, { reason: 'x' })).status).toBe(422);
      const res = await post(ctx.doctor.token, `visit-documents/${doc.id}/cancel`, { reason: 'Issued on the wrong visit' });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ status: 'cancelled', cancelled: { reason: 'Issued on the wrong visit' } });
      expect((await post(ctx.doctor.token, `visit-documents/${doc.id}/cancel`, { reason: 'Again please' })).status).toBe(409);
      const next = await issued(encounterId);
      expect(next.number).not.toBe(doc.number);
      expect((await get(ctx.doctor.token, `visit-documents/${doc.id}`)).body.data.status).toBe('cancelled');
    });

    it('corrects in one step: the report is cancelled and its text comes back as the prefill of the next issue, linked once', async () => {
      const encounterId = await visitOf();
      const doc = await issued(encounterId);
      const res = await post(ctx.doctor.token, `visit-documents/${doc.id}/correct`, { reason: 'A wrong date in the text' });
      expect(res.status).toBe(200);
      expect(res.body.data.cancelled.status).toBe('cancelled');
      expect(res.body.data.prefill).toMatchObject({ supersedes_id: doc.id, body_en: doc.body_en });
      const fixed = await issued(encounterId, { supersedes_id: doc.id, body_en: `${STATEMENT_EN} (corrected)` });
      expect(fixed.supersedes_id).toBe(doc.id);
      expect((await issue(ctx.doctor.token, encounterId, { supersedes_id: doc.id })).status).toBe(409); // already corrected
      const live = await issued(encounterId);
      expect((await issue(ctx.doctor.token, encounterId, { supersedes_id: live.id })).status).toBe(409); // not a cancelled report
    });
  });

  describe('the wording of the templates', () => {
    it('the Owner and Admin edit it, only the Owner confirms, editing clears the confirmation, and a report keeps the state it was issued in', async () => {
      const admin = await createUserWithRoles(app, ctx, ['admin']);
      const encounterId = await visitOf();
      const before = await issued(encounterId);
      expect(before.wording_confirmed).toBe(false);

      expect((await post(admin.token, 'visit-document-templates/medical_report/confirm')).status).toBe(403); // Admin cannot confirm
      expect((await put(ctx.doctor.token, 'visit-document-templates/medical_report', { body_en: 'x {{statement}}', body_ar: 'y {{statement}}' })).status).toBe(403);
      expect((await post(ctx.ownerToken, 'visit-document-templates/medical_report/confirm')).status).toBe(200);
      const after = await issued(encounterId);
      expect(after.wording_confirmed).toBe(true);
      expect((await get(ctx.doctor.token, `visit-documents/${before.id}`)).body.data.wording_confirmed).toBe(false); // the earlier one keeps its mark

      const edited = await put(admin.token, 'visit-document-templates/medical_report', { body_en: 'Examined on {{date}}. {{statement}}', body_ar: 'فُحص بتاريخ {{date}}. {{statement}}' });
      expect(edited.status).toBe(200);
      expect(edited.body.data).toMatchObject({ confirmed: false, is_seed: false });
      expect((await issued(encounterId)).wording_confirmed).toBe(false);
    });

    it('a medical report wording must keep the statement slot, both languages are required and the sick leave has no template', async () => {
      expect((await put(ctx.ownerToken, 'visit-document-templates/medical_report', { body_en: 'No slot here', body_ar: 'لا شيء {{statement}}' })).status).toBe(400);
      expect((await put(ctx.ownerToken, 'visit-document-templates/medical_report', { body_en: 'Only English {{statement}}' })).status).toBe(422);
      expect((await put(ctx.ownerToken, 'visit-document-templates/sick_leave', { body_en: 'x', body_ar: 'y' })).status).toBe(422);
      const list = await get(ctx.ownerToken, 'visit-document-templates');
      expect(list.body.data.map((t: { kind: string }) => t.kind).sort()).toEqual(['medical_report', 'review_notice']);
    });
  });

  describe('the review notice', () => {
    it('is refused without a follow-up date or a later booked appointment, and otherwise renders the wording in both languages without storing anything', async () => {
      const patientId = await patient('Reviewer');
      const encounterId = await visitOf(ctx.doctor.token, patientId);
      const none = await get(ctx.doctor.token, `encounters/${encounterId}/visit-documents/review-notice`);
      expect(none.status).toBe(409);

      await prisma.encounter.update({ where: { id: encounterId }, data: { follow_up_needed: true, follow_up_date: new Date(`${dayFromToday(14)}T00:00:00Z`), follow_up_notes: 'Check the filling' } });
      const res = await get(ctx.doctor.token, `encounters/${encounterId}/visit-documents/review-notice`);
      expect(res.status).toBe(200);
      expect(res.body.data.follow_up).toMatchObject({ date: dayFromToday(14), source: 'visit', reason: 'Check the filling' });
      expect(res.body.data.body_en).toContain(dayFromToday(14));
      expect(res.body.data.body_ar).toContain(dayFromToday(14));
      expect(await prisma.visitDocument.count({ where: { encounter_id: encounterId } })).toBe(0);
    });

    it('falls back to the earliest later booked appointment of the patient', async () => {
      const patientId = await patient('Booked');
      const encounterId = await visitOf(ctx.doctor.token, patientId);
      await prisma.appointment.create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.doctor.id, appointment_number: `A-VD-${seq}`, date: new Date(`${dayFromToday(10)}T00:00:00Z`),
          start_time: '09:30', end_time: '10:00', duration: 30, status: 'scheduled', created_by: ctx.userId,
        } as never,
      });
      const res = await get(ctx.doctor.token, `encounters/${encounterId}/visit-documents/review-notice`);
      expect(res.status).toBe(200);
      expect(res.body.data.follow_up).toMatchObject({ date: dayFromToday(10), time: '09:30', source: 'appointment' });
    });
  });

  describe('the detailed doctor\'s report', () => {
    it('carries the visit with its procedures, diagnoses and follow-up, lists the attachments with which can be embedded, and never carries money', async () => {
      const patientId = await patient('Detail');
      const encounterId = await visitOf(ctx.doctor.token, patientId);
      expect((await post(ctx.doctor.token, `encounters/${encounterId}/procedures`, { name: 'Filling', unit_price: '100.00' })).status).toBe(201);
      const doc = (extra: Record<string, unknown>) =>
        prisma.document.create({
          data: {
            branch_id: ctx.branchId, patient_id: patientId, encounter_id: encounterId, uploaded_by: ctx.doctor.id, file_name: 'x', file_path: `vd/${Math.random()}`, file_size: 1000,
            mime_type: 'image/png', category: 'xray', title: 'Image', ...extra,
          } as never,
        });
      const png = await doc({ title: 'Periapical', tooth_numbers: [36] });
      const big = await doc({ title: 'Huge scan', file_size: 6 * 1024 * 1024 });
      const pdf = await doc({ title: 'Lab report', mime_type: 'application/pdf', file_name: 'lab.pdf' });
      const priv = await doc({ title: 'Private note image', is_private: true });
      await doc({ title: 'Archived', archived_at: new Date() });

      const res = await get(ctx.doctor.token, `encounters/${encounterId}/detailed-report`);
      expect(res.status).toBe(200);
      const report = res.body.data;
      expect(report.procedures).toEqual([expect.objectContaining({ name: 'Filling', status: 'completed' })]);
      expect(report.complaint).toBe('Pain in a lower molar');
      const byId = Object.fromEntries(report.attachments.map((a: { id: string; embeddable: boolean }) => [a.id, a.embeddable]));
      expect(byId[png.id]).toBe(true);
      expect(byId[big.id]).toBe(false); // over 5 MB: listed, never embedded
      expect(byId[pdf.id]).toBe(false); // a PDF is listed by name only
      expect(byId[priv.id]).toBe(true); // a provider sees private documents
      expect(report.attachments).toHaveLength(4); // the archived one never
      expect(JSON.stringify(report)).not.toMatch(/unit_price|amount|balance|invoice/i);

      // An Assistant is not a provider: the private document is not offered to them.
      const assistant = await createUserWithRoles(app, ctx, ['assistant']);
      const asAssistant = await get(assistant.token, `encounters/${encounterId}/detailed-report`);
      expect(asAssistant.status).toBe(200);
      expect(asAssistant.body.data.attachments.map((a: { id: string }) => a.id)).not.toContain(priv.id);
    });
  });

  describe('reading and printing', () => {
    it('a Doctor with own scope reaches only their visits\' reports; the Receptionist reaches only issued reports of today\'s visits', async () => {
      const encounterId = await visitOf();
      const doc = await issued(encounterId);
      expect((await get(ctx.doctor.token, `visit-documents/${doc.id}`)).status).toBe(200);
      expect((await get(ctx.otherDoctor.token, `visit-documents/${doc.id}`)).status).toBe(404);
      const desk = await get(ctx.receptionist.token, `visit-documents/${doc.id}`);
      expect(desk.status).toBe(200);
      expect(desk.body.data.letterhead.clinic).toMatchObject({ license_number: 'CL-LIC-9' });
      // The desk cannot list a visit's documents (Read) and a cancelled one is not reachable.
      expect((await get(ctx.receptionist.token, `encounters/${encounterId}/visit-documents`)).status).toBe(403);
      await post(ctx.doctor.token, `visit-documents/${doc.id}/cancel`, { reason: 'Cancelled for the test' });
      expect((await get(ctx.receptionist.token, `visit-documents/${doc.id}`)).status).toBe(404);
      // Yesterday's visit is not today's either.
      const old = await issued(await visitOf());
      await prisma.encounter.update({ where: { id: (await prisma.visitDocument.findUniqueOrThrow({ where: { id: old.id } })).encounter_id }, data: { encounter_date: new Date(`${dayFromToday(-1)}T00:00:00Z`) } });
      expect((await get(ctx.receptionist.token, `visit-documents/${old.id}`)).status).toBe(404);
    });

    it('the patient\'s reports list and the visit list show issued and cancelled ones with the prefill, the window and the letterhead', async () => {
      const patientId = await patient('Lister');
      const encounterId = await visitOf(ctx.doctor.token, patientId);
      await issued(encounterId);
      const list = await get(ctx.doctor.token, `encounters/${encounterId}/visit-documents`);
      expect(list.status).toBe(200);
      expect(list.body.data).toMatchObject({ window_open: true, issuer: { is_provider: true, has_license: true } });
      expect(list.body.data.prefill.body_en).toContain('Pain in a lower molar');
      expect(list.body.data.letterhead.patient).toMatchObject({ patient_number: expect.stringMatching(/^P-VD-/) });
      expect(list.body.data.wording_confirmed).toHaveProperty('medical_report');
      const mine = await get(ctx.doctor.token, `patients/${patientId}/visit-documents`);
      expect(mine.status).toBe(200);
      expect(mine.body.data).toHaveLength(1);
    });
  });
});
