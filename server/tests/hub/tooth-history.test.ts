import bcrypt from 'bcryptjs';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { randomUUID } from 'crypto';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';

/**
 * 021 US2 (FR-012–FR-015; MVP v1.16 §7 rule 10, §21 hub edge cases 4–5; research R6): everything recorded about one
 * tooth in one list, newest first — status changes from the tooth record's audit trail, conditions with their status
 * changes, procedures, findings that name the tooth, planned items, perio readings per completed exam with their
 * trend, and the documents tagged with it. Each entry names its source; kinds the caller may not read are left out.
 */

interface Entry {
  kind: string;
  occurred_at: string;
  source: { type: string; id: string; number?: string | null };
  trend?: 'improved' | 'stable' | 'worse' | null;
  data: Record<string, unknown> & { tooth_number: number };
}

const ALL_KINDS = ['status', 'conditions', 'procedures', 'findings', 'plans', 'perio', 'documents'];
const at = (iso: string) => new Date(iso);

describe('GET /patients/:id/teeth/:toothNumber/history', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  const users = {} as Record<'doctor' | 'doctor2' | 'assistant' | 'receptionist' | 'reader', { id: string; token: string }>;
  let patientId: string;
  let foreignId: string;
  const ids = {} as Record<string, string>;

  const createUser = async (key: keyof typeof users, roleId: string, isProvider: boolean) => {
    const email = `${key}-tooth@test.clinic`;
    const user = await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: key, last_name: 'User', is_provider: isProvider, user_roles: { create: [{ role_id: roleId }] },
      },
    });
    users[key] = { id: user.id, token: await loginAs(app, email) };
  };

  /** A custom role: reads the chart and the visits, but neither plans, perio exams nor documents. */
  const chartReaderRole = async () => {
    const wanted = [['patients', 'read'], ['dental_chart', 'read'], ['encounters', 'read']];
    const permissions = await prisma.permission.findMany({ where: { OR: wanted.map(([resource, action]) => ({ resource, action })) } });
    return prisma.role.create({
      data: {
        organization_id: ctx.organizationId, name: 'Chart reader', slug: 'chart_reader',
        role_permissions: { create: permissions.map((p) => ({ permission_id: p.id, scope: 'all' as const })) },
      },
    });
  };

  const history = (token: string, tooth: number | string, query = '', id = patientId) =>
    request(app).get(`/api/v1/patients/${id}/teeth/${tooth}/history${query}`).set(bearer(token));

  const entriesOf = async (token: string, tooth: number, query = ''): Promise<Entry[]> => {
    const res = await history(token, tooth, query);
    expect(res.status).toBe(200);
    return res.body.data.entries;
  };

  let encounterSeq = 0;
  const encounter = async (key: string, provider_id: string, date: string) => {
    const row = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id, encounter_number: `ENC-TH-${++encounterSeq}`,
        encounter_date: at(`${date}T00:00:00.000Z`), status: 'completed', created_by: provider_id,
      },
    });
    ids[key] = row.id;
    ids[`${key}Number`] = row.encounter_number;
    return row;
  };

  const procedure = async (
    key: string,
    encounter_id: string,
    provider_id: string,
    tooth_record_id: string,
    tooth_number: number,
    input: { name: string; kind: 'filling' | 'crown' | 'extraction' | 'other'; performed_at: string; status?: 'completed' | 'cancelled'; surfaces?: string[]; material?: string; deleted?: boolean },
  ) => {
    const performed_at = at(input.performed_at);
    const row = await prisma.procedure.create({
      data: {
        encounter_id, patient_id: patientId, provider_id, name: input.name, tooth_number, tooth_surface: input.surfaces ?? [], unit_price: 100, total_price: 100,
        status: input.status ?? 'completed', performed_at,
      },
    });
    await prisma.toothProcedure.create({
      data: {
        tooth_record_id, procedure_id: row.id, kind: input.kind, surfaces: input.surfaces ?? [], material: input.material ?? null, performed_at,
        deleted_at: input.deleted ? at('2026-06-01T00:00:00.000Z') : null,
      },
    });
    ids[key] = row.id;
    return row;
  };

  const audit = (entity_type: string, entity_id: string, created_at: string, changes: Prisma.InputJsonValue, description: string) =>
    prisma.auditLog.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, user_id: users.doctor.id, action: 'update', entity_type, entity_id, description,
        changes, created_at: at(created_at),
      },
    });

  const SITES = ['mb', 'b', 'db', 'ml', 'l', 'dl'] as const;
  type Reading = { pd: number[]; bleeding?: number[]; gm?: number[]; mobility?: number; furcation_b?: number };
  const exam = async (key: string, exam_date: string, readings: Record<number, Reading>, status: 'completed' | 'draft' = 'completed', deleted = false) => {
    const row = await prisma.perioExam.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, examiner_id: users.doctor.id, exam_date: at(`${exam_date}T00:00:00.000Z`), status,
        completed_at: status === 'completed' ? at(`${exam_date}T15:00:00.000Z`) : null, was_completed: status === 'completed',
        deleted_at: deleted ? at(`${exam_date}T16:00:00.000Z`) : null,
        teeth: {
          create: Object.entries(readings).map(([n, r]) => ({
            tooth_number: Number(n), mobility: r.mobility ?? null, furcation_b: r.furcation_b ?? null,
            sites: {
              create: SITES.map((site, i) => ({
                site, probing_depth: r.pd[i], gingival_margin: r.gm?.[i] ?? null, bleeding: (r.bleeding ?? []).includes(i), suppuration: false,
              })),
            },
          })),
        },
      },
    });
    ids[key] = row.id;
    return row;
  };

  const document = async (key: string, title: string, tooth_numbers: number[], created_at: string, extra: { is_private?: boolean; archived?: boolean; category?: 'xray' | 'photo' | 'other' } = {}) => {
    const row = await prisma.document.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, uploaded_by: users.doctor.id, file_name: `${key}.png`, file_path: `x/${key}`, file_size: 10,
        mime_type: 'image/png', category: extra.category ?? 'xray', title, tooth_numbers, is_private: extra.is_private ?? false,
        archived_at: extra.archived ? at('2026-02-10T00:00:00.000Z') : null, created_at: at(created_at),
      },
    });
    ids[key] = row.id;
    return row;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    await createUser('doctor', ctx.roles.doctor, true);
    await createUser('doctor2', ctx.roles.doctor, true);
    await createUser('assistant', ctx.roles.assistant, false);
    await createUser('receptionist', ctx.roles.receptionist, false);
    await createUser('reader', (await chartReaderRole()).id, false);

    const patient = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: 'P-TH-1', first_name: 'Omar', last_name: 'Saleh', phone: '+966500004001', gender: 'male',
        date_of_birth: at('2008-04-01T00:00:00.000Z'),
      },
    });
    patientId = patient.id;
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Elsewhere' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'E', code: 'E' } });
    foreignId = (await prisma.patient.create({ data: { branch_id: otherBranch.id, patient_number: 'X-TH-1', first_name: 'S', last_name: 'T', phone: '+966500004002' } })).id;

    // A mixed chart: permanent 3, 4 and 14 with the primary second molar 55 still recorded (4 is its successor).
    const chart = await prisma.dentalChart.create({ data: { patient_id: patientId } });
    const tooth = async (n: number) => (ids[`t${n}`] = (await prisma.toothRecord.create({ data: { dental_chart_id: chart.id, tooth_number: n } })).id);
    for (const n of [3, 4, 14, 55]) await tooth(n);

    const e0 = await encounter('e0', users.doctor.id, '2019-06-01');
    const e1 = await encounter('e1', users.doctor.id, '2026-01-10');
    const e2 = await encounter('e2', users.doctor.id, '2026-02-01');
    const e3 = await encounter('e3', users.doctor2.id, '2026-05-01');

    // Tooth 3: caries found in e1, filled in e2 (which treated the caries), crowned in e3; a cancelled post in e3;
    // a procedure that moved off the tooth (soft-removed row) is not its history.
    ids.caries3 = (
      await prisma.toothCondition.create({
        data: { tooth_record_id: ids.t3, encounter_id: e1.id, condition: 'caries', surfaces: ['O'], severity: 'moderate', status: 'treated', diagnosed_at: at('2026-01-10T09:00:00.000Z'), resolved_at: at('2026-02-01T10:00:00.000Z') },
      })
    ).id;
    await procedure('filling3', e2.id, users.doctor.id, ids.t3, 3, { name: 'Composite filling', kind: 'filling', performed_at: '2026-02-01T10:00:00.000Z', surfaces: ['O'], material: 'Composite' });
    await audit('tooth_condition', ids.caries3, '2026-02-01T10:00:01.000Z', { status: { before: 'active', after: 'treated' } }, `procedure:${ids.filling3}`);
    await procedure('crown3', e3.id, users.doctor2.id, ids.t3, 3, { name: 'Zirconia crown', kind: 'crown', performed_at: '2026-05-01T11:00:00.000Z', material: 'Zirconia' });
    await procedure('post3', e3.id, users.doctor2.id, ids.t3, 3, { name: 'Post and core', kind: 'other', performed_at: '2026-05-01T11:30:00.000Z', status: 'cancelled' });
    await procedure('moved3', e3.id, users.doctor2.id, ids.t3, 3, { name: 'Moved away', kind: 'other', performed_at: '2026-05-01T11:40:00.000Z', deleted: true });

    // Findings: one of the doctor's naming 3 and 14, one of another doctor's naming 3, one deleted.
    ids.finding3 = (await prisma.diagnosis.create({ data: { encounter_id: e1.id, patient_id: patientId, name: 'Dentine caries', name_ar: 'تسوس العاج', code: 'K02.52', certainty: 'confirmed', tooth_numbers: [3, 14], created_at: at('2026-01-10T09:05:00.000Z') } })).id;
    ids.finding3other = (await prisma.diagnosis.create({ data: { encounter_id: e3.id, patient_id: patientId, name: 'Cracked tooth', certainty: 'provisional', tooth_numbers: [3], created_at: at('2026-05-01T11:10:00.000Z') } })).id;
    await prisma.diagnosis.create({ data: { encounter_id: e1.id, patient_id: patientId, name: 'Removed finding', tooth_numbers: [3], deleted_at: at('2026-01-11T00:00:00.000Z') } });

    // Plans: an accepted plan with a completed crown on 3 (and an item on 14), a cancelled plan's onlay on 3, a deleted item.
    const plan = async (key: string, plan_number: string, status: 'accepted' | 'cancelled') => {
      const row = await prisma.treatmentPlan.create({ data: { branch_id: ctx.branchId, patient_id: patientId, provider_id: users.doctor.id, plan_number, title: `Plan ${plan_number}`, status } });
      ids[key] = row.id;
      return (await prisma.treatmentPhase.create({ data: { treatment_plan_id: row.id, phase_number: 1, name: 'Phase 1', sort_order: 1 } })).id;
    };
    const phaseA = await plan('planA', 'TP-TH-1', 'accepted');
    const phaseB = await plan('planB', 'TP-TH-2', 'cancelled');
    const item = (treatment_phase_id: string, name: string, tooth_number: number, status: 'planned' | 'completed' | 'cancelled', created_at: string, deleted = false) =>
      prisma.plannedProcedure.create({
        data: {
          treatment_phase_id, name, tooth_number, status, dental_kind: 'crown', estimated_price: 10, final_price: 10, sort_order: 1, created_at: at(created_at),
          deleted_at: deleted ? at('2026-03-02T00:00:00.000Z') : null,
        },
      });
    ids.item3 = (await item(phaseA, 'Crown', 3, 'completed', '2026-03-01T08:00:00.000Z')).id;
    await item(phaseA, 'Crown on 14', 14, 'planned', '2026-03-01T08:01:00.000Z');
    await item(phaseA, 'Deleted item', 3, 'planned', '2026-03-01T08:02:00.000Z', true);
    ids.onlay3 = (await item(phaseB, 'Onlay', 3, 'cancelled', '2026-02-15T08:00:00.000Z')).id;

    // Perio: three completed exams; a later draft and a deleted exam are not history.
    await exam('examA', '2026-01-05', {
      3: { pd: [3, 4, 3, 3, 2, 3], mobility: 0, furcation_b: 1 },
      14: { pd: [3, 4, 3, 3, 3, 3], bleeding: [1] },
    });
    await exam('examB', '2026-03-05', {
      3: { pd: [4, 6, 4, 3, 3, 3], bleeding: [0, 1], gm: [1, 2, 0, 0, 0, 0], mobility: 1, furcation_b: 2 },
      14: { pd: [3, 5, 3, 3, 3, 3], bleeding: [1] },
    });
    await exam('examC', '2026-06-05', {
      3: { pd: [3, 4, 3, 3, 2, 3], mobility: 1, furcation_b: 1 },
      14: { pd: [3, 5, 3, 3, 3, 3] },
    });
    await exam('examDraft', '2026-07-01', { 3: { pd: [9, 9, 9, 9, 9, 9] } }, 'draft');
    await exam('examDeleted', '2026-04-01', { 3: { pd: [9, 9, 9, 9, 9, 9] } }, 'completed', true);

    // Documents tagged with 3: an X-ray, a private photo (also 14), an archived one; one tagged with 14 only.
    await document('xray3', 'Bitewing right', [3], '2026-02-01T12:00:00.000Z');
    await document('photo3', 'Crack close-up', [3, 14], '2026-05-01T12:00:00.000Z', { is_private: true, category: 'photo' });
    await document('archived3', 'Old periapical', [3], '2026-01-20T12:00:00.000Z', { archived: true });
    await document('xray14', 'Left bitewing', [14], '2026-02-02T12:00:00.000Z');

    // Tooth 14: a periapical lesion treated without any audit trail (recorded before the trail kept the change).
    await prisma.toothCondition.create({
      data: { tooth_record_id: ids.t14, condition: 'periapical_lesion', severity: 'mild', status: 'treated', diagnosed_at: at('2026-03-20T09:00:00.000Z'), resolved_at: at('2026-04-01T09:00:00.000Z') },
    });

    // The primary second molar 55: caries in 2018, extracted in e0 (the extraction marked it missing); its successor 4 has caries under watch.
    await prisma.toothCondition.create({ data: { tooth_record_id: ids.t55, condition: 'caries', severity: 'severe', status: 'active', diagnosed_at: at('2018-03-01T09:00:00.000Z') } });
    await procedure('extraction55', e0.id, users.doctor.id, ids.t55, 55, { name: 'Extraction', kind: 'extraction', performed_at: '2019-06-01T10:00:00.000Z' });
    await audit('tooth_record', ids.t55, '2019-06-01T10:00:05.000Z', { status: { before: 'present', after: 'missing' } }, `procedure:${ids.extraction55}`);
    await prisma.toothCondition.create({ data: { tooth_record_id: ids.t4, condition: 'caries', severity: 'mild', status: 'monitoring', diagnosed_at: at('2026-03-01T09:00:00.000Z') } });

    // Tooth 3's status changed through the API (the audit middleware records it); a notes-only change is not a status change.
    expect((await request(app).put(`/api/v1/teeth/${ids.t3}`).set(bearer(ownerToken)).send({ status: 'impacted' })).status).toBe(200);
    await waitForAudit({ entity_type: 'tooth_record', entity_id: ids.t3, action: 'update' });
    expect((await request(app).put(`/api/v1/teeth/${ids.t3}`).set(bearer(ownerToken)).send({ notes: 'Watch the crown margin' })).status).toBe(200);
    for (let i = 0; i < 80 && (await prisma.auditLog.count({ where: { entity_type: 'tooth_record', entity_id: ids.t3 } })) < 2; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
  });
  afterAll(disconnectDb);

  it('lists every kind of record about the tooth, newest first, each with its source', async () => {
    const res = await history(ownerToken, 3);
    expect(res.status).toBe(200);
    expect(res.body.data.tooth_number).toBe(3);
    expect(res.body.data.kinds).toEqual(ALL_KINDS);
    const entries: Entry[] = res.body.data.entries;
    expect(new Set(entries.map((e) => e.kind))).toEqual(new Set(ALL_KINDS));
    const stamps = entries.map((e) => e.occurred_at);
    expect(stamps).toEqual([...stamps].sort().reverse());
    for (const entry of entries) {
      expect(entry.source.id).toEqual(expect.any(String));
      expect(entry.data.tooth_number).toBe(3);
    }
  });

  it('gives status changes from the tooth record\'s audit trail — not other edits', async () => {
    const status = await entriesOf(ownerToken, 3, '?kinds=status');
    expect(status).toHaveLength(1);
    expect(status[0]).toMatchObject({
      kind: 'status', source: { type: 'tooth', id: ids.t3 },
      data: { changes: { status: { before: 'present', after: 'impacted' } }, by: { id: ctx.userId, name: 'Admin User' } },
    });
  });

  it('links a status change made by a procedure to that procedure\'s visit', async () => {
    const status = (await entriesOf(ownerToken, 55, '?kinds=status')).filter((e) => e.data.tooth_number === 55);
    expect(status).toEqual([
      expect.objectContaining({
        occurred_at: '2019-06-01T10:00:05.000Z', source: { type: 'encounter', id: ids.e0, number: ids.e0Number },
        data: expect.objectContaining({ changes: { status: { before: 'present', after: 'missing' } } }),
      }),
    ]);
  });

  it('gives each condition when it was recorded and every status change after it', async () => {
    const conditions = await entriesOf(ownerToken, 3, '?kinds=conditions');
    expect(conditions).toEqual([
      expect.objectContaining({
        occurred_at: '2026-02-01T10:00:01.000Z', source: { type: 'encounter', id: ids.e2, number: ids.e2Number },
        data: expect.objectContaining({ event: 'status_changed', condition_id: ids.caries3, condition: 'caries', from: 'active', to: 'treated' }),
      }),
      expect.objectContaining({
        occurred_at: '2026-01-10T09:00:00.000Z', source: { type: 'encounter', id: ids.e1, number: ids.e1Number },
        data: expect.objectContaining({ event: 'recorded', condition_id: ids.caries3, condition: 'caries', surfaces: ['O'], severity: 'moderate', status: 'treated' }),
      }),
    ]);
  });

  it('marks a condition treated at its resolution date when the trail has no record of the change', async () => {
    const conditions = await entriesOf(ownerToken, 14, '?kinds=conditions');
    expect(conditions.map((e) => [e.occurred_at, e.data.event, e.data.from ?? null, e.data.to ?? null])).toEqual([
      ['2026-04-01T09:00:00.000Z', 'status_changed', null, 'treated'],
      ['2026-03-20T09:00:00.000Z', 'recorded', null, null],
    ]);
  });

  it('lists the tooth\'s procedures with their visit, a cancelled one with its state, and not one that moved away', async () => {
    const procedures = await entriesOf(ownerToken, 3, '?kinds=procedures');
    expect(procedures.map((e) => e.data.procedure_id)).toEqual([ids.post3, ids.crown3, ids.filling3]);
    expect(procedures[0]).toMatchObject({ source: { type: 'encounter', id: ids.e3, number: ids.e3Number }, data: { name: 'Post and core', status: 'cancelled', kind: 'other' } });
    expect(procedures[1].data).toMatchObject({ name: 'Zirconia crown', kind: 'crown', material: 'Zirconia', status: 'completed', provider: { id: users.doctor2.id } });
    expect(procedures[2]).toMatchObject({ occurred_at: '2026-02-01T10:00:00.000Z', data: { kind: 'filling', surfaces: ['O'], material: 'Composite', covered: false } });
  });

  it('lists the findings that name the tooth, deleted ones left out', async () => {
    const findings = await entriesOf(ownerToken, 3, '?kinds=findings');
    expect(findings.map((e) => e.data.finding_id)).toEqual([ids.finding3other, ids.finding3]);
    expect(findings[1]).toMatchObject({
      source: { type: 'encounter', id: ids.e1, number: ids.e1Number },
      data: { name: 'Dentine caries', name_ar: 'تسوس العاج', code: 'K02.52', certainty: 'confirmed', tooth_numbers: [3, 14], finding_kind: 'diagnosis', encounter_status: 'completed' },
    });
  });

  it('lists the planned items of every plan — a cancelled plan\'s item with its state — linked to the plan', async () => {
    const plans = await entriesOf(ownerToken, 3, '?kinds=plans');
    expect(plans.map((e) => e.data.item_id)).toEqual([ids.item3, ids.onlay3]);
    expect(plans[0]).toMatchObject({ source: { type: 'treatment_plan', id: ids.planA, number: 'TP-TH-1' }, data: { name: 'Crown', status: 'completed', plan_status: 'accepted', dental_kind: 'crown' } });
    expect(plans[1]).toMatchObject({ source: { type: 'treatment_plan', id: ids.planB, number: 'TP-TH-2' }, data: { name: 'Onlay', status: 'cancelled', plan_status: 'cancelled' } });
  });

  it('gives the perio readings of every completed exam with the change since the exam before', async () => {
    const perio = await entriesOf(ownerToken, 3, '?kinds=perio');
    expect(perio.map((e) => e.source)).toEqual([
      { type: 'perio_exam', id: ids.examC },
      { type: 'perio_exam', id: ids.examB },
      { type: 'perio_exam', id: ids.examA },
    ]);
    expect(perio.map((e) => e.trend)).toEqual(['improved', 'worse', null]);
    expect(perio[1]).toMatchObject({
      occurred_at: '2026-03-05T12:00:00.000Z',
      data: {
        exam_date: '2026-03-05', max_pd: 6, bleeding_sites: 2, measured_sites: 6, mobility: 1, furcation: 2, max_recession: 2,
        previous: { exam_id: ids.examA, exam_date: '2026-01-05', max_pd: 4, bleeding_sites: 0 },
      },
    });
    expect(perio[2].data).toMatchObject({ max_pd: 4, bleeding_sites: 0, furcation: 1, max_recession: null, previous: null });
  });

  it('marks a change under 2 mm with unchanged bleeding stable, and bleeding that stops improved (§7 rule 10)', async () => {
    const perio = await entriesOf(ownerToken, 14, '?kinds=perio');
    expect(perio.map((e) => [e.data.exam_date, e.trend])).toEqual([
      ['2026-06-05', 'improved'],
      ['2026-03-05', 'stable'],
      ['2026-01-05', null],
    ]);
  });

  it('lists the documents tagged with the tooth — archived ones marked, private ones only for those who may see them (§16 rule 8)', async () => {
    const forDoctor = await entriesOf(users.doctor.token, 3, '?kinds=documents');
    expect(forDoctor.map((e) => e.source.id)).toEqual([ids.photo3, ids.xray3, ids.archived3]);
    expect(forDoctor[0]).toMatchObject({ source: { type: 'document' }, data: { title: 'Crack close-up', category: 'photo', is_private: true, archived: false } });
    expect(forDoctor[2].data).toMatchObject({ title: 'Old periapical', archived: true });

    const forAssistant = await entriesOf(users.assistant.token, 3, '?kinds=documents');
    expect(forAssistant.map((e) => e.source.id)).toEqual([ids.xray3, ids.archived3]);
  });

  it('filters by kind', async () => {
    const res = await history(ownerToken, 3, '?kinds=perio,documents');
    expect(res.status).toBe(200);
    expect(new Set(res.body.data.entries.map((e: Entry) => e.kind))).toEqual(new Set(['perio', 'documents']));
    expect(res.body.data.kinds).toEqual(ALL_KINDS);
  });

  it('leaves out — without an error — the kinds a role may not read', async () => {
    const res = await history(users.reader.token, 3);
    expect(res.status).toBe(200);
    expect(res.body.data.kinds).toEqual(['status', 'conditions', 'procedures', 'findings']);
    const kinds = new Set(res.body.data.entries.map((e: Entry) => e.kind));
    expect(kinds).toEqual(new Set(['status', 'conditions', 'procedures', 'findings']));
    // Asking for a kind they may not read is not an error either: there is just nothing.
    const plans = await history(users.reader.token, 3, '?kinds=plans');
    expect(plans.status).toBe(200);
    expect(plans.body.data.entries).toEqual([]);
  });

  it('narrows the findings of a doctor to their own visits (Encounters Read, own scope)', async () => {
    const findings = await entriesOf(users.doctor.token, 3, '?kinds=findings');
    expect(findings.map((e) => e.data.finding_id)).toEqual([ids.finding3]);
  });

  it('shows a primary tooth and its permanent successor together, each entry labelled with its tooth (§21 hub case 4)', async () => {
    const forSuccessor = await entriesOf(ownerToken, 4);
    expect(new Set(forSuccessor.map((e) => e.data.tooth_number))).toEqual(new Set([4, 55]));
    const caries = forSuccessor.filter((e) => e.kind === 'conditions' && e.data.event === 'recorded');
    expect(caries.map((e) => [e.data.tooth_number, e.data.status])).toEqual([[4, 'monitoring'], [55, 'active']]);
    expect(forSuccessor.find((e) => e.kind === 'procedures')?.data).toMatchObject({ tooth_number: 55, kind: 'extraction' });

    const forPrimary = await entriesOf(ownerToken, 55);
    expect(forPrimary.map((e) => `${e.kind}:${e.occurred_at}`)).toEqual(forSuccessor.map((e) => `${e.kind}:${e.occurred_at}`));
    // A permanent molar has no predecessor: only its own records.
    expect(new Set((await entriesOf(ownerToken, 3)).map((e) => e.data.tooth_number))).toEqual(new Set([3]));
  });

  it('answers an empty history for a tooth with no records', async () => {
    const res = await history(ownerToken, 30);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ tooth_number: 30, kinds: ALL_KINDS, entries: [] });
  });

  it('answers 422 for a number that is not a stored tooth, or an unknown kind', async () => {
    for (const tooth of ['0', '33', '50', '56', '86', '99', 'abc', '3.5', '-3']) {
      const res = await history(ownerToken, tooth);
      expect({ tooth, status: res.status }).toEqual({ tooth, status: 422 });
    }
    expect((await history(ownerToken, 3, '?kinds=perio,gossip')).status).toBe(422);
    expect((await history(ownerToken, 3, '', 'not-a-uuid')).status).toBe(422);
  });

  it('answers 404 for a patient of another organisation or an unknown one', async () => {
    expect((await history(ownerToken, 3, '', foreignId)).status).toBe(404);
    expect((await history(ownerToken, 3, '', randomUUID())).status).toBe(404);
  });

  it('refuses a role without Dental Chart Read (403)', async () => {
    expect((await history(users.receptionist.token, 3)).status).toBe(403);
  });

  it('is an ordinary read — not recorded in the audit trail', async () => {
    const before = await prisma.auditLog.count({ where: { action: 'read' } });
    await history(ownerToken, 3);
    await new Promise((r) => setTimeout(r, 300));
    expect(await prisma.auditLog.count({ where: { action: 'read' } })).toBe(before);
  });
});
