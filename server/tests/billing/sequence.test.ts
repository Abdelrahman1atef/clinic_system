import prisma from '../../src/config/db';
import { nextSequence, nextSequenceTx, padSequence, yearlySequenceName } from '../../src/shared/sequence';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';

/** 022 research R6 / SC-003: numbers without gaps. */
describe('billing sequences', () => {
  let organizationId: string;

  beforeAll(async () => {
    await resetDb();
    organizationId = (await seedOrgBranchAdmin()).organizationId;
  });
  afterAll(disconnectDb);

  it('rolls the increment back with a failed transaction', async () => {
    const first = await prisma.$transaction((tx) => nextSequenceTx(tx, organizationId, 'rollback'));
    expect(first).toBe(1);
    await expect(
      prisma.$transaction(async (tx) => {
        expect(await nextSequenceTx(tx, organizationId, 'rollback')).toBe(2);
        throw new Error('abort');
      })
    ).rejects.toThrow('abort');
    expect(await prisma.$transaction((tx) => nextSequenceTx(tx, organizationId, 'rollback'))).toBe(2);
  });

  it('hands out 20 parallel numbers with no gap and no duplicate', async () => {
    const numbers = await Promise.all(Array.from({ length: 20 }, () => prisma.$transaction((tx) => nextSequenceTx(tx, organizationId, 'parallel'))));
    expect([...numbers].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('shares one counter with nextSequence', async () => {
    expect(await nextSequence(organizationId, 'shared')).toBe(1);
    expect(await prisma.$transaction((tx) => nextSequenceTx(tx, organizationId, 'shared'))).toBe(2);
  });

  it('restarts a yearly name in a new year of the organisation time zone while payment keeps counting', async () => {
    const zone = 'Asia/Riyadh';
    // 2026-12-31 22:00 UTC is already 2027-01-01 01:00 in Riyadh (UTC+3).
    const lastOf2026 = new Date('2026-12-31T20:59:00Z');
    const firstOf2027 = new Date('2026-12-31T21:00:00Z');
    expect(yearlySequenceName('invoice', lastOf2026, zone)).toBe('invoice:2026');
    expect(yearlySequenceName('invoice', firstOf2027, zone)).toBe('invoice:2027');

    const next = (name: string) => prisma.$transaction((tx) => nextSequenceTx(tx, organizationId, name));
    expect(await next(yearlySequenceName('invoice', lastOf2026, zone))).toBe(1);
    expect(await next(yearlySequenceName('invoice', lastOf2026, zone))).toBe(2);
    expect(await next('payment')).toBe(1);
    expect(await next(yearlySequenceName('invoice', firstOf2027, zone))).toBe(1);
    expect(await next('payment')).toBe(2);
    expect(padSequence(1)).toBe('00001');
  });
});
