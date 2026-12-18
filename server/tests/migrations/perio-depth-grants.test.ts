import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

const PAIRS = [
  ['perio_chart', 'analyze'],
  ['microbiology', 'read'],
  ['microbiology', 'write'],
] as const;

const pairFilter = { OR: PAIRS.map(([resource, action]) => ({ resource, action })) };

/** The `perio_depth` migration (021 data-model Migration 3). */
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_perio_depth'));
  if (!folder) throw new Error('perio_depth migration not found');
  return fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
};

/** The hand-written data step at the end of the migration, split into statements without comment lines. */
const dataStepStatements = (): string[] => {
  const sql = migrationSql();
  return sql
    .slice(sql.indexOf('-- DATA STEP'))
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
};

const runDataStep = async () => {
  for (const statement of dataStepStatements()) await prisma.$executeRawUnsafe(statement);
};

/** slug -> "resource:action" -> scope, for one organisation's roles and the three new pairs. */
const grantsOf = async (organizationId: string) => {
  const rows = await prisma.rolePermission.findMany({
    where: { role: { organization_id: organizationId }, permission: pairFilter },
    include: { role: { select: { slug: true } }, permission: { select: { resource: true, action: true } } },
  });
  const out: Record<string, Record<string, string>> = {};
  for (const r of rows) {
    (out[r.role.slug] ??= {})[`${r.permission.resource}:${r.permission.action}`] = r.scope;
  }
  return out;
};

afterAll(disconnectDb);

/** MVP v1.16 §20: research figures for Owner/Admin/Doctor; microbiology for the four clinical roles. */
const MICRO = { 'microbiology:read': 'all', 'microbiology:write': 'all' };
const EXPECTED = {
  owner: { 'perio_chart:analyze': 'all', ...MICRO },
  admin: { 'perio_chart:analyze': 'all', ...MICRO },
  doctor: { 'perio_chart:analyze': 'all', ...MICRO },
  assistant: MICRO,
};

/** Existing organisations' system roles receive the new defaults once, on upgrade; custom roles nothing. */
describe('migration perio_depth: permission data step', () => {
  let one: SeededContext;
  let customRoleId: string;

  beforeAll(async () => {
    await resetDb();
    one = await seedOrgBranchAdmin();
    const two = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Second Clinic' } });
    await prisma.role.create({ data: { organization_id: two.id, name: 'Doctor', slug: 'doctor', is_system: true } });
    await prisma.role.create({ data: { organization_id: two.id, name: 'Receptionist', slug: 'receptionist', is_system: true } });
    const custom = await prisma.role.create({ data: { organization_id: one.organizationId, name: 'Custom', slug: 'custom' } });
    customRoleId = custom.id;
    // "Before the pairs existed": remove the three pairs' grants from the seeded organisation.
    await prisma.rolePermission.deleteMany({ where: { permission: pairFilter } });
  });

  it('says the same as config/permissions.ts (the catalogue new organisations are seeded from)', () => {
    const fromConfig: Record<string, Record<string, string>> = {};
    for (const slug of SYSTEM_ROLE_SLUGS) {
      for (const g of DEFAULT_ROLE_GRANTS[slug]) {
        if (PAIRS.some(([resource, action]) => g.resource === resource && g.action === action)) {
          (fromConfig[slug] ??= {})[`${g.resource}:${g.action}`] = g.scope;
        }
      }
    }
    expect(fromConfig).toEqual(EXPECTED);
  });

  it('grants the documented defaults, with their scopes, to the system roles of every organisation', async () => {
    await runDataStep();
    expect(await grantsOf(one.organizationId)).toEqual(EXPECTED);
    const second = await prisma.organization.findFirstOrThrow({ where: { name: 'Second Clinic' } });
    expect(await grantsOf(second.id)).toEqual({ doctor: EXPECTED.doctor });
  });

  it('changes nothing on a second run', async () => {
    const before = await prisma.rolePermission.count();
    const permissions = await prisma.permission.count();
    await runDataStep();
    expect(await prisma.rolePermission.count()).toBe(before);
    expect(await prisma.permission.count()).toBe(permissions);
    expect(await grantsOf(one.organizationId)).toEqual(EXPECTED);
  });

  it('gives a custom role nothing, and leaves an existing grant as an administrator set it', async () => {
    // An administrator narrowed the doctor's write grant after the upgrade: a re-run must not widen it back.
    const write = await prisma.permission.findFirstOrThrow({ where: { resource: 'microbiology', action: 'write' } });
    await prisma.rolePermission.update({
      where: { role_id_permission_id: { role_id: one.roles.doctor, permission_id: write.id } },
      data: { scope: 'own' },
    });
    await runDataStep();
    const grants = await grantsOf(one.organizationId);
    expect(grants.custom).toBeUndefined();
    expect(await prisma.rolePermission.count({ where: { role_id: customRoleId } })).toBe(0);
    expect(grants.doctor['microbiology:write']).toBe('own');
    expect(grants.assistant).toEqual(EXPECTED.assistant);
  });
});

/** The hand-written parts of the migration: NOT NULL lists, CHECKs, defaults and the new tables' keys. */
describe('migration perio_depth: columns and constraints', () => {
  let ctx: SeededContext;
  let patientId: string;
  let examId: string;
  let readingId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '0501111111' },
    });
    patientId = patient.id;
    const exam = await prisma.perioExam.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, examiner_id: ctx.userId, exam_date: new Date('2026-10-02'),
        teeth: { create: [{ tooth_number: 3 }, { tooth_number: 30, implant: true }] },
      },
      include: { teeth: true },
    });
    examId = exam.id;
    readingId = exam.teeth.find((t) => t.tooth_number === 3)!.id;
  });

  it('defaults: an initial exam with no index set; readings with nothing copied', async () => {
    const exam = await prisma.perioExam.findUniqueOrThrow({ where: { id: examId }, include: { teeth: true } });
    expect(exam.exam_type).toBe('initial');
    expect(exam.exam_type_label).toBeNull();
    expect(exam.indices).toEqual([]);
    for (const tooth of exam.teeth) expect(tooth.copied_layers).toEqual([]);
    const nulls = await prisma.$queryRawUnsafe<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM perio_exams WHERE indices IS NULL`,
    );
    expect(nulls[0].n).toBe(0);
    // 23502 = not_null_violation.
    await expect(prisma.$executeRawUnsafe(`UPDATE perio_exams SET indices = NULL WHERE id = '${examId}'`)).rejects.toThrow(/23502/);
    await expect(prisma.$executeRawUnsafe(`UPDATE perio_tooth_readings SET copied_layers = NULL WHERE id = '${readingId}'`)).rejects.toThrow(
      /23502/,
    );
  });

  it('names a custom exam by its label and no other type (rule P14)', async () => {
    const update = (data: { exam_type?: 'initial' | 'custom' | 're_evaluation'; exam_type_label?: string | null }) =>
      prisma.perioExam.update({ where: { id: examId }, data });
    await expect(update({ exam_type: 'custom' })).rejects.toThrow(/perio_exams_exam_type_label_check/);
    await expect(update({ exam_type: 'custom', exam_type_label: '   ' })).rejects.toThrow(/perio_exams_exam_type_label_check/);
    await expect(update({ exam_type: 're_evaluation', exam_type_label: 'Six weeks' })).rejects.toThrow(/perio_exams_exam_type_label_check/);
    expect((await update({ exam_type: 'custom', exam_type_label: 'Pre-surgical' })).exam_type_label).toBe('Pre-surgical');
    expect((await update({ exam_type: 're_evaluation', exam_type_label: null })).exam_type).toBe('re_evaluation');
  });

  it('lists index sets only (rule P10) and copyable layers only (rule P18)', async () => {
    await expect(prisma.perioExam.update({ where: { id: examId }, data: { indices: ['plaque', 'tartar'] } })).rejects.toThrow(
      /perio_exams_indices_check/,
    );
    await prisma.perioExam.update({ where: { id: examId }, data: { indices: ['plaque', 'pi_gi', 'implant_indices', 'recession'] } });
    await expect(prisma.perioToothReading.update({ where: { id: readingId }, data: { copied_layers: ['notes'] } })).rejects.toThrow(
      /perio_tooth_readings_copied_layers_check/,
    );
    await prisma.perioToothReading.update({
      where: { id: readingId },
      data: { copied_layers: ['skipped', 'mobility', 'furcation', 'pd', 'gm', 'bleeding', 'plaque'] },
    });
  });

  it('keeps keratinised width 0-15 mm and Miller class 1-4 per side (rule P12)', async () => {
    const update = (data: Partial<Record<'ktw_b' | 'ktw_l' | 'miller_b' | 'miller_l', number>>) =>
      prisma.perioToothReading.update({ where: { id: readingId }, data });
    for (const data of [{ ktw_b: 16 }, { ktw_l: -1 }]) await expect(update(data)).rejects.toThrow(/perio_tooth_readings_ktw_check/);
    for (const data of [{ miller_b: 0 }, { miller_l: 5 }]) await expect(update(data)).rejects.toThrow(/perio_tooth_readings_miller_check/);
    const ok = await prisma.perioToothReading.update({
      where: { id: readingId },
      data: { ktw_b: 0, ktw_l: 15, miller_b: 1, miller_l: 4, phenotype: 'thin', cej_visible_b: true, step_l: false },
    });
    expect(ok).toMatchObject({ ktw_b: 0, ktw_l: 15, miller_b: 1, miller_l: 4, phenotype: 'thin', cej_visible_b: true, cej_visible_l: null, step_l: false });
  });

  it('keeps the plaque, gingival and Mombelli indices 0-3 (rule P10)', async () => {
    for (const field of ['plaque_index', 'gingival_index', 'mpi', 'mbi'] as const) {
      await expect(
        prisma.perioSite.create({ data: { tooth_reading_id: readingId, site: 'mb', [field]: 4 } }),
      ).rejects.toThrow(/perio_sites_indices_check/);
    }
    const site = await prisma.perioSite.create({
      data: { tooth_reading_id: readingId, site: 'mb', plaque: false, plaque_index: 0, gingival_index: 3, mpi: 0, mbi: 3 },
    });
    expect(site).toMatchObject({ plaque: false, plaque_index: 0, gingival_index: 3 });
    const blank = await prisma.perioSite.create({ data: { tooth_reading_id: readingId, site: 'b' } });
    expect(blank.plaque).toBeNull();
  });

  it('holds one assessment per exam with its ranges and the confirmed state rule (§18)', async () => {
    const base = { perio_exam_id: examId, patient_id: patientId, branch_id: ctx.branchId, suggested: { diagnosis: 'periodontitis' } };
    for (const data of [{ hba1c: 2.9 }, { hba1c: 20.1 }, { teeth_lost_perio: 33 }, { bone_loss_pct: 101 }, { recall_interval_months: 5 }]) {
      await expect(prisma.perioAssessment.create({ data: { ...base, ...data } })).rejects.toThrow(/perio_assessments_ranges_check/);
    }
    await expect(prisma.perioAssessment.create({ data: { ...base, suggested: [] } })).rejects.toThrow(/perio_assessments_json_check/);
    await expect(
      prisma.perioAssessment.create({ data: { ...base, status: 'confirmed', diagnosis: 'periodontitis', stage: 'stage_3', confirmed_at: new Date() } }),
    ).rejects.toThrow(/perio_assessments_confirmed_check/);
    await expect(prisma.perioAssessment.create({ data: { ...base, status: 'confirmed', diagnosis: 'gingivitis' } })).rejects.toThrow(
      /perio_assessments_confirmed_check/,
    );

    const row = await prisma.perioAssessment.create({
      data: { ...base, hba1c: 7.5, teeth_lost_perio: 2, bone_loss_pct: 40, recall_interval_months: 3, smoking: 'ten_or_more', diabetes: 'hba1c_7_or_more' },
    });
    expect(row.status).toBe('suggested');
    expect(Number(row.hba1c)).toBe(7.5);
    await expect(prisma.perioAssessment.create({ data: base })).rejects.toMatchObject({ code: 'P2002' });
    const confirmed = await prisma.perioAssessment.update({
      where: { id: row.id },
      data: { status: 'confirmed', diagnosis: 'periodontitis', stage: 'stage_3', extent: 'generalized', grade: 'grade_b', confirmed_at: new Date(), confirmed_by: ctx.userId },
    });
    expect(confirmed.status).toBe('confirmed');
  });

  it('stores microbiology counts as one object per sample', async () => {
    const base = { patient_id: patientId, branch_id: ctx.branchId, sample_date: new Date('2026-10-01'), recorded_by: ctx.userId };
    await expect(prisma.microbiologySample.create({ data: { ...base, counts: [1, 2] } })).rejects.toThrow(/microbiology_samples_counts_check/);
    const sample = await prisma.microbiologySample.create({ data: { ...base, counts: { aa: 0, pg: 5, total: 7 }, sites: '16 MB, 46 DB' } });
    expect(sample.deleted_at).toBeNull();
    expect(sample.counts).toEqual({ aa: 0, pg: 5, total: 7 });
  });
});
