import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';

/**
 * SC-010: the seven converted columns are typed at the database level and
 * reject values outside the spec's allowed set.
 */
describe('typed enum columns (FR-005a, SC-010)', () => {
  let branchId: string;
  let organizationId: string;

  beforeAll(async () => {
    await resetDb();
    const ctx = await seedOrgBranchAdmin();
    branchId = ctx.branchId;
    organizationId = ctx.organizationId;
  });

  afterAll(disconnectDb);

  const insertPatient = (column: string, value: string) =>
    prisma.$executeRawUnsafe(
      `INSERT INTO "patients" (id, branch_id, patient_number, first_name, last_name, phone, created_at, updated_at, ${column})
       VALUES (gen_random_uuid(), $1::uuid, $2, 'T', 'P', '+966500000001', now(), now(), $3::"${enumTypeFor(column)}")`,
      branchId,
      `P-${column}-${value}`.slice(0, 40),
      value
    );

  const enumTypeFor = (column: string) =>
    ({ gender: 'Gender', blood_type: 'BloodType', referral_source: 'ReferralSource', status: 'PatientStatus' })[column]!;

  it.each([
    ['gender', 'male'],
    ['blood_type', 'A+'],
    ['referral_source', 'walk_in'],
    ['status', 'deceased'],
  ])('accepts allowed value %s = %s', async (column, value) => {
    await expect(insertPatient(column, value)).resolves.toBe(1);
  });

  it.each([
    ['gender', 'Male'],
    ['gender', 'unknown'],
    ['blood_type', 'A'],
    ['referral_source', 'tv'],
    ['status', 'archived'],
  ])('rejects value outside the allowed set %s = %s', async (column, value) => {
    await expect(insertPatient(column, value)).rejects.toThrow(/invalid input value for enum/i);
  });

  it('rejects an unknown Organization.status and User.status', async () => {
    await expect(
      prisma.$executeRawUnsafe(`UPDATE "organizations" SET status = 'bogus'::"OrganizationStatus" WHERE id = $1::uuid`, organizationId)
    ).rejects.toThrow(/invalid input value for enum/i);
    await expect(
      prisma.$executeRawUnsafe(`UPDATE "users" SET status = 'bogus'::"UserStatus" WHERE organization_id = $1::uuid`, organizationId)
    ).rejects.toThrow(/invalid input value for enum/i);
  });

  it('rejects unknown room type/status (feature 006 typed enums)', async () => {
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "rooms" (id, branch_id, name, type, created_at, updated_at) VALUES (gen_random_uuid(), $1::uuid, 'R', 'lounge'::"RoomType", now(), now())`,
        branchId
      )
    ).rejects.toThrow(/invalid input value for enum/i);
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "rooms" (id, branch_id, name, status, created_at, updated_at) VALUES (gen_random_uuid(), $1::uuid, 'R', 'closed'::"RoomStatus", now(), now())`,
        branchId
      )
    ).rejects.toThrow(/invalid input value for enum/i);
  });

  it('rejects unknown appointment status/type (feature 007 typed enums)', async () => {
    await expect(prisma.$executeRawUnsafe(`SELECT 'later'::"AppointmentStatus"`)).rejects.toThrow(/invalid input value for enum/i);
    await expect(prisma.$executeRawUnsafe(`SELECT 'party'::"AppointmentType"`)).rejects.toThrow(/invalid input value for enum/i);
    await expect(prisma.$executeRawUnsafe(`SELECT 'scheduled'::"AppointmentStatus"`)).resolves.toBeDefined();
  });

  it('keeps the spec literals for blood types through the Prisma client', async () => {
    const patient = await prisma.patient.create({
      data: { branch_id: branchId, patient_number: 'P-BT-1', first_name: 'B', last_name: 'T', phone: '+966500000002', blood_type: 'O_NEG' },
    });
    const raw = await prisma.$queryRawUnsafe<{ blood_type: string }[]>(`SELECT blood_type::text FROM "patients" WHERE id = $1::uuid`, patient.id);
    expect(raw[0].blood_type).toBe('O-');
  });
});
