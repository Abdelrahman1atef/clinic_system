import { prisma, disconnectDb } from '../setup/db';
import { canonicalPhone, phoneSearchNeedle, COUNTRY_PHONE } from '../../src/shared/phone';

/** MVP v1.5 §7 rule 3 (013 B008-1, research R11): one canonical form for matching phone numbers. */
const CASES: [string | null, string | null, string | null][] = [
  // raw, country, canonical
  ['0501234567', 'SA', '+966501234567'],
  ['050-123-4567', 'SA', '+966501234567'],
  ['+966 50 123 4567', 'SA', '+966501234567'],
  ['00966501234567', 'SA', '+966501234567'],
  ['966501234567', 'SA', '+966501234567'],
  ['501234567', 'SA', '+966501234567'],
  ['0501234567', 'sa', '+966501234567'],
  ['+20 10 1234 5678', 'SA', '+201012345678'],
  ['12345', 'SA', '12345'],
  ['0501234567', 'US', '0501234567'],
  ['0501234567', null, '0501234567'],
  ['+15551234567', 'US', '+15551234567'],
  ['0501234567', 'AE', '+971501234567'],
  ['041234567', 'AE', '+97141234567'],
  ['55123456', 'KW', '+96555123456'],
  ['055123456', 'KW', '055123456'],
  ['33123456', 'QA', '+97433123456'],
  ['36123456', 'BH', '+97336123456'],
  ['92123456', 'OM', '+96892123456'],
  ['01012345678', 'EG', '+201012345678'],
  ['0791234567', 'JO', '+962791234567'],
  ['', 'SA', null],
  [null, 'SA', null],
  ['---', 'SA', null],
];

describe('canonicalPhone / phoneSearchNeedle', () => {
  afterAll(disconnectDb);

  it.each(CASES)('canonicalPhone(%p, %p) = %p', (raw, iso, expected) => {
    expect(canonicalPhone(raw, iso)).toBe(expected);
  });

  it('builds search needles from 6 digits up', () => {
    expect(phoneSearchNeedle('05012', 'SA')).toBeNull();
    expect(phoneSearchNeedle('050123', 'SA')).toBe('+96650123');
    expect(phoneSearchNeedle('+966 50 123', 'SA')).toBe('+96650123');
    expect(phoneSearchNeedle('00966501', 'SA')).toBe('+966501');
    expect(phoneSearchNeedle('966501234567', 'SA')).toBe('966501234567');
    expect(phoneSearchNeedle('501234567', 'SA')).toBe('501234567');
    expect(phoneSearchNeedle('0501234567', 'KW')).toBe('0501234567');
  });

  it('the migration SQL function agrees with the TypeScript rules on every case (parity)', async () => {
    for (const [raw, iso, expected] of CASES) {
      const rows = await prisma.$queryRaw<{ v: string | null }[]>`SELECT canonical_phone(${raw}, ${iso}) AS v`;
      expect({ raw, iso, v: rows[0].v }).toEqual({ raw, iso, v: expected });
    }
    expect(Object.keys(COUNTRY_PHONE).sort()).toEqual(['AE', 'BH', 'EG', 'JO', 'KW', 'OM', 'QA', 'SA']);
  });
});
