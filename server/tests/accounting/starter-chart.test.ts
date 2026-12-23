import fs from 'fs';
import path from 'path';
import type { AccountingAccountSourceKey } from '@prisma/client';
import { SOURCE_MAPPING_TYPES } from '../../src/modules/accounting/accounting-mappings';
import { STARTER_CHART } from '../../src/modules/accounting/starter-chart';

/**
 * 079 WP-02 (#553): the chart a local installation opens its books with.
 *
 * The chart exists twice, because the server cannot import from the client: here, and as `starterChart` in the setup screen. Two charts that drift
 * are the same defect class as a chart that does not exist - a clinic's book would be created with accounts the screen does not offer, or the screen
 * would offer accounts the posting code does not map - so the second case below reads the client file and fails when the two lists differ.
 *
 * The client file is read as text rather than imported: `client/` and `server/` are separate builds with separate tsconfigs, and the entries are
 * written one object per line in a fixed field order, which is what makes this exact rather than approximate.
 */
const CLIENT_FILE = path.resolve(__dirname, '../../../client/src/components/accounting/AccountingSetup.tsx');

interface ClientAccount {
  code: string; name_en: string; name_ar: string; type: string; statement_key: string; source_mapping: string; is_control: boolean;
}

const readClientChart = (): ClientAccount[] => {
  const text = fs.readFileSync(CLIENT_FILE, 'utf8');
  const pattern = /\{ code: '([^']+)', name_en: '([^']*)', name_ar: '([^']*)', type: '([^']+)', statement_key: '([^']+)', source_mapping: '([^']+)', is_control: (true|false) \}/g;
  return [...text.matchAll(pattern)].map((m) => ({
    code: m[1], name_en: m[2], name_ar: m[3], type: m[4], statement_key: m[5], source_mapping: m[6], is_control: m[7] === 'true',
  }));
};

describe('the local installation starter chart (079 #553)', () => {
  it('is a chart the book setup would accept: unique codes, unique mappings, and every mapping of the right account type', () => {
    expect(STARTER_CHART.length).toBeGreaterThan(20);
    expect(new Set(STARTER_CHART.map(({ code }) => code)).size).toBe(STARTER_CHART.length);
    const mappings = STARTER_CHART.map(({ source_mapping }) => source_mapping).filter((mapping) => mapping !== null);
    expect(new Set(mappings).size).toBe(mappings.length);
    for (const { source_mapping, type } of STARTER_CHART) {
      if (source_mapping === null || source_mapping === undefined) continue;
      expect(SOURCE_MAPPING_TYPES[source_mapping]).toBe(type);
    }
  });

  it('carries the four accounts the posting code cannot work without', () => {
    const codes = new Set(STARTER_CHART.map(({ source_mapping }) => source_mapping));
    // cash, patient receivables, service revenue and the opening equity account: without these a paid invoice has nowhere to post.
    const required: AccountingAccountSourceKey[] = ['cash_drawer', 'patient_receivable', 'service_revenue', 'opening_equity'];
    for (const mapping of required) expect(codes.has(mapping)).toBe(true);
  });

  it('is the same chart the setup screen offers, field for field', () => {
    const client = readClientChart();
    // A guard on the guard: if the client file changes shape, this fails loudly instead of silently comparing nothing.
    expect(client.length).toBeGreaterThan(20);
    expect(STARTER_CHART.map((account) => ({
      code: account.code, name_en: account.name_en, name_ar: account.name_ar, type: account.type,
      statement_key: account.statement_key, source_mapping: account.source_mapping, is_control: account.is_control,
    }))).toEqual(client);
  });
});
