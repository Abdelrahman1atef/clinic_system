import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

const PAIRS = [
  ['insurance_companies', 'read'],
  ['insurance_companies', 'write'],
] as const;

const pairFilter = { OR: PAIRS.map(([resource, action]) => ({ resource, action })) };

/** The `hub_cycle` migration (021 research R1, data-model Migration 1). */
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_hub_cycle'));
  if (!folder) throw new Error('hub_cycle migration not found');
  return fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
};

/** Splits a block of the migration into statements, comment lines removed. */
const statements = (block: string): string[] =>
  block
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);

/** The hand-written data step at the end of the migration (MVP v1.16 §20 note on Insurance Companies). */
const dataStepStatements = (): string[] => {
  const sql = migrationSql();
  return statements(sql.slice(sql.indexOf('-- DATA STEP')));
};

const runDataStep = async () => {
  for (const statement of dataStepStatements()) await prisma.$executeRawUnsafe(statement);
};

/** slug -> "resource:action" -> scope, for one organisation's roles and the two new pairs. */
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

/** MVP v1.16 §20: every role reads the companies; Owner, Admin and Accountant maintain them. */
const EXPECTED = {
  owner: { 'insurance_companies:read': 'all', 'insurance_companies:write': 'all' },
  admin: { 'insurance_companies:read': 'all', 'insurance_companies:write': 'all' },
  doctor: { 'insurance_companies:read': 'all' },
  assistant: { 'insurance_companies:read': 'all' },
  receptionist: { 'insurance_companies:read': 'all' },
  accountant: { 'insurance_companies:read': 'all', 'insurance_companies:write': 'all' },
};

/** Existing organisations' system roles receive the Insurance Companies defaults once, on upgrade; custom roles nothing. */
describe('migration hub_cycle: permission data step', () => {
  let one: SeededContext;
  let customRoleId: string;

  beforeAll(async () => {
    await resetDb();
    one = await seedOrgBranchAdmin();
    const two = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Second Clinic' } });
    await prisma.role.create({ data: { organization_id: two.id, name: 'Doctor', slug: 'doctor', is_system: true } });
    await prisma.role.create({ data: { organization_id: two.id, name: 'Accountant', slug: 'accountant', is_system: true } });
    const custom = await prisma.role.create({ data: { organization_id: one.organizationId, name: 'Custom', slug: 'custom' } });
    customRoleId = custom.id;
    // "Before the pairs existed": remove the two pairs' grants from the seeded organisation.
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
    expect(await grantsOf(second.id)).toEqual({ doctor: EXPECTED.doctor, accountant: EXPECTED.accountant });
  });

  it('changes nothing on a second run', async () => {
    const before = await prisma.rolePermission.count();
    const permissions = await prisma.permission.count();
    await runDataStep();
    expect(await prisma.rolePermission.count()).toBe(before);
    expect(await prisma.permission.count()).toBe(permissions);
    expect(await grantsOf(one.organizationId)).toEqual(EXPECTED);
  });

  it('gives a custom role neither pair, and leaves an existing grant as an administrator set it', async () => {
    // An administrator narrowed the owner's write grant after the upgrade: a re-run must not widen it back.
    const write = await prisma.permission.findFirstOrThrow({ where: { resource: 'insurance_companies', action: 'write' } });
    await prisma.rolePermission.update({
      where: { role_id_permission_id: { role_id: one.roles.owner, permission_id: write.id } },
      data: { scope: 'own' },
    });
    await runDataStep();
    const grants = await grantsOf(one.organizationId);
    expect(grants.custom).toBeUndefined();
    expect(await prisma.rolePermission.count({ where: { role_id: customRoleId } })).toBe(0);
    expect(grants.owner['insurance_companies:write']).toBe('own');
    expect(grants.doctor).toEqual(EXPECTED.doctor);
  });
});

/** The hand-written parts of the migration: CHECKs, partial unique indexes, defaults and the phone backfill. */
describe('migration hub_cycle: constraints and backfill', () => {
  let ctx: SeededContext;
  let patientId: string;
  let encounterId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    const patient = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '0501111111',
        phone_secondary: '050 123 4567', whatsapp_number: '00971501234567',
      },
    });
    patientId = patient.id;
    const encounter = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, encounter_number: 'ENC-00001',
        encounter_date: new Date('2026-10-01'), created_by: ctx.userId,
      },
    });
    encounterId = encounter.id;
  });

  it('defaults: dictation off and a 14-day follow-up window; visits are new consultations with the case open', async () => {
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    expect(org.voice_dictation_enabled).toBe(false);
    expect(org.follow_up_window_days).toBe(14);
    const encounter = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } });
    expect(encounter.visit_category).toBe('new_consultation');
    expect(encounter.case_closed).toBe(false);
    expect(encounter.case_closed_at).toBeNull();
  });

  it('keeps the follow-up window between 1 and 365 days', async () => {
    for (const days of [0, 366]) {
      await expect(
        prisma.organization.update({ where: { id: ctx.organizationId }, data: { follow_up_window_days: days } }),
      ).rejects.toThrow(/organizations_follow_up_window_days_check/);
    }
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { follow_up_window_days: 365 } });
  });

  it('allows a laterality only on a finding without teeth', async () => {
    const base = { encounter_id: encounterId, patient_id: patientId, name: 'Temporomandibular joint disorder' };
    await expect(prisma.diagnosis.create({ data: { ...base, laterality: 'left', tooth_numbers: [3] } })).rejects.toThrow(
      /diagnoses_laterality_check/,
    );
    const ok = await prisma.diagnosis.create({ data: { ...base, laterality: 'bilateral' } });
    expect(ok.laterality).toBe('bilateral');
    await prisma.diagnosis.create({ data: { ...base, tooth_numbers: [3] } });
  });

  it('stores one dismissal per encounter, rule and tooth', async () => {
    const row = { encounter_id: encounterId, rule_key: 'caries_d2', tooth_number: 3, dismissed_by: ctx.userId };
    await prisma.findingSuggestionDismissal.create({ data: row });
    await expect(prisma.findingSuggestionDismissal.create({ data: row })).rejects.toMatchObject({ code: 'P2002' });
    await prisma.findingSuggestionDismissal.create({ data: { ...row, tooth_number: 4 } });
  });

  it('keeps employee numbers unique within the organisation when set', async () => {
    const base = { organization_id: ctx.organizationId, branch_id: ctx.branchId, password_hash: 'x', first_name: 'A', last_name: 'B' };
    await prisma.user.create({ data: { ...base, email: 'n1@test.clinic', employee_number: 'E-001' } });
    await expect(prisma.user.create({ data: { ...base, email: 'n2@test.clinic', employee_number: 'E-001' } })).rejects.toMatchObject({
      code: 'P2002',
    });
    await prisma.user.create({ data: { ...base, email: 'n3@test.clinic' } });
    await prisma.user.create({ data: { ...base, email: 'n4@test.clinic' } });
    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other Clinic' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Main', code: 'MAIN' } });
    await prisma.user.create({
      data: { ...base, organization_id: other.id, branch_id: otherBranch.id, email: 'n5@test.clinic', employee_number: 'E-001' },
    });
  });

  it('keeps one current coverage per patient and the per-type rules', async () => {
    const company = await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Gulf Health' } });
    await expect(
      prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Gulf Health' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    const base = { patient_id: patientId, recorded_by: ctx.userId };

    await expect(prisma.patientCoverage.create({ data: { ...base, file_type: 'discount' } })).rejects.toThrow(
      /patient_coverages_discount_check/,
    );
    await expect(
      prisma.patientCoverage.create({ data: { ...base, file_type: 'insurance', insurance_company_id: company.id } }),
    ).rejects.toThrow(/patient_coverages_insurance_check/);
    await expect(
      prisma.patientCoverage.create({ data: { ...base, file_type: 'insurance', card_expiry: new Date('2027-01-31') } }),
    ).rejects.toThrow(/patient_coverages_insurance_check/);
    for (const field of ['discount_pct', 'copay_pct', 'medication_copay_pct'] as const) {
      await expect(
        prisma.patientCoverage.create({ data: { ...base, file_type: 'discount', discount_pct: 10, [field]: 100.5 } }),
      ).rejects.toThrow(/patient_coverages_percentages_check/);
    }

    const first = await prisma.patientCoverage.create({ data: { ...base, file_type: 'discount', discount_pct: 15 } });
    expect(first.is_current).toBe(true);
    expect(first.valid_from).toBeInstanceOf(Date);
    await expect(
      prisma.patientCoverage.create({
        data: { ...base, file_type: 'insurance', insurance_company_id: company.id, card_expiry: new Date('2027-01-31'), copay_pct: 20 },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await prisma.patientCoverage.update({ where: { id: first.id }, data: { is_current: false, valid_to: new Date('2026-10-01') } });
    await prisma.patientCoverage.create({
      data: { ...base, file_type: 'insurance', insurance_company_id: company.id, card_expiry: new Date('2027-01-31'), copay_pct: 20 },
    });
    expect(await prisma.patientCoverage.count({ where: { patient_id: patientId } })).toBe(2);
  });

  it('backfills the secondary and WhatsApp numbers in canonical form with the branch country', async () => {
    const sql = migrationSql();
    const backfill = statements(sql).filter((s) => s.startsWith('UPDATE "patients"'));
    expect(backfill.length).toBeGreaterThan(0);
    await prisma.patient.update({ where: { id: patientId }, data: { phone_secondary_normalized: null, whatsapp_normalized: null } });
    for (const statement of backfill) await prisma.$executeRawUnsafe(statement);
    const patient = await prisma.patient.findUniqueOrThrow({ where: { id: patientId } });
    expect(patient.phone_secondary_normalized).toBe('+966501234567');
    expect(patient.whatsapp_normalized).toBe('+971501234567');
  });
});
