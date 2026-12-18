import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, loginAs, staffOf, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit, expectNoAudit } from '../setup/audit';
import { msg, msgWith, field } from '../setup/i18n';
import { nowInZone, parseDate } from '../../src/shared/time';
import { SEGMENT_LIMITS } from '../../src/modules/segment/segment.constants';

/**
 * 024 T021 (MVP v1.19 §14 rule 11, research R6; contracts/endpoints.md *Segments* export; spec US3, D6): `POST
 * /segments/:id/export` — a CSV file (UTF-8 BOM, CRLF) of the segment's patients by patient number, 27 fixed columns
 * headed in the request language, value labels in that language, formula cells neutralised (§21 Segmentation #11), an
 * optional *only patients who agreed to marketing*, at most `SEGMENT_LIMITS.EXPORT_MAX_ROWS` rows; each export audited
 * (action `export`, the row count and the option); Segmentation Read only.
 */

const COLUMNS = [
  'patient_number', 'first_name', 'middle_name', 'last_name', 'first_name_ar', 'middle_name_ar', 'last_name_ar', 'gender', 'age',
  'date_of_birth', 'phone', 'whatsapp_number', 'email', 'city', 'country', 'nationality', 'preferred_language', 'tags', 'referral_source',
  'registration_date', 'last_visit_date', 'total_visits', 'outstanding_balance', 'whatsapp_opt_in', 'sms_opt_in', 'email_opt_in', 'marketing_opt_in',
];

/** Full years on the organisation's date today. */
const ageOn = (birth: string, today: string) => {
  const [by, bm, bd] = birth.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
};

/** A minimal RFC 4180 reader: quoted cells, doubled quotes, CRLF rows. */
const parseCsv = (text: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows;
};

/** Reads the response as raw bytes (the BOM and the encoding are part of what is tested). */
/** Lets the audit queue write what earlier requests recorded (entries are written asynchronously — spec §17). */
const settleAudit = () => new Promise((r) => setTimeout(r, 400));

const binary = (res: request.Response, callback: (err: Error | null, body: Buffer) => void) => {
  const stream = res as unknown as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  stream.on('end', () => callback(null, Buffer.concat(chunks)));
};

describe('segment export (rule 11)', () => {
  let ctx: SeededContext;
  let owner: string;
  let admin: string;
  const others = {} as Record<'receptionist' | 'doctor' | 'assistant' | 'accountant', string>;
  let segmentId: string;
  let emptySegmentId: string;
  let arabicSegmentId: string;
  let counter = 0;

  const exportCsv = (token: string, id: string, body?: Record<string, unknown>, language: 'en' | 'ar' = 'en') => {
    const req = request(app).post(`/api/v1/segments/${id}/export`).set(bearer(token)).set('Accept-Language', language).buffer(true).parse(binary);
    return body === undefined ? req : req.send(body);
  };
  const rowsOf = (res: request.Response) => {
    const body = res.body as Buffer;
    expect([...body.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = body.subarray(3).toString('utf8');
    // Rows end with CRLF only (a header-only file is one line).
    expect(text.replace(/\r\n/g, '')).not.toContain('\n');
    return parseCsv(text);
  };
  const fieldErrors = (res: request.Response) => JSON.parse((res.body as Buffer).toString('utf8')).error as { field: string; message: string }[];
  const jsonOf = (res: request.Response) => JSON.parse((res.body as Buffer).toString('utf8'));

  const VIP = { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'vip' }] };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    owner = await loginAs(app);
    admin = (await createUserWithRoles(app, ctx, ['admin'])).token;
    for (const slug of ['receptionist', 'doctor', 'assistant', 'accountant'] as const) others[slug] = (await createUserWithRoles(app, ctx, [slug])).token;

    const x1 = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: 'X-1', first_name: '=1+1', last_name: 'Patient, Jr', first_name_ar: 'سارة', middle_name_ar: 'محمد',
        last_name_ar: 'أحمد', gender: 'female', date_of_birth: parseDate('1990-05-05'), phone: '+966500003001', whatsapp_number: '0500003002',
        email: 'x1@test.clinic', city: 'Riyadh', country: 'Saudi Arabia', nationality: 'SA', preferred_language: 'ar', tags: ['VIP', 'Ortho'],
        referral_source: 'social_media', registration_date: new Date('2026-01-15T22:30:00.000Z'), last_visit_date: parseDate('2026-09-01'),
      },
    });
    await prisma.marketingConsent.create({ data: { patient_id: x1.id, whatsapp_opt_in: true, sms_opt_in: false, email_opt_in: true, marketing_opt_in: true } });
    for (let i = 0; i < 2; i++) {
      counter += 1;
      await prisma.encounter.create({
        data: {
          branch_id: ctx.branchId, patient_id: x1.id, provider_id: ctx.userId, created_by: ctx.userId, encounter_number: `ENC-EXP-${counter}`,
          encounter_date: parseDate('2026-09-01'), status: 'completed',
        },
      });
    }
    await prisma.invoice.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: x1.id, invoice_date: parseDate('2026-09-01'), created_by: ctx.userId,
        status: 'issued', patient_balance: 250, balance: 250,
      },
    });
    await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: 'X-2', first_name: 'Omar', middle_name: 'Ali', last_name: 'Saleh', gender: 'male',
        phone: '0500003003', tags: ['vip'], preferred_language: 'en', registration_date: new Date('2026-02-01T09:00:00.000Z'),
      },
    });
    await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: 'X-3', first_name: 'Not', last_name: 'Included', gender: 'female', date_of_birth: parseDate('1980-01-01'),
        phone: '0500003004', tags: ['Other'],
      },
    });

    segmentId = (await prisma.savedSegment.create({ data: { organization_id: ctx.organizationId, name: 'VIP Patients', filters: VIP, created_by: ctx.userId } })).id;
    emptySegmentId = (
      await prisma.savedSegment.create({
        data: { organization_id: ctx.organizationId, name: 'Nobody', filters: { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'none' }] }, created_by: ctx.userId },
      })
    ).id;
    arabicSegmentId = (await prisma.savedSegment.create({ data: { organization_id: ctx.organizationId, name: 'مرضى VIP', filters: VIP, created_by: ctx.userId } })).id;
  });
  afterAll(disconnectDb);

  it('sends a CSV attachment named after the segment and the date (UTF-8 BOM, CRLF)', async () => {
    const res = await exportCsv(owner, segmentId);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    const today = nowInZone('Asia/Riyadh').date;
    expect(res.headers['content-disposition']).toContain('attachment;');
    expect(res.headers['content-disposition']).toContain(`filename="segment-vip-patients-${today}.csv"`);
    expect(res.headers['cache-control']).toBe('private, no-store');
    rowsOf(res);
  });

  it('writes the 27 columns in order, headed in English, rows by patient number, values as labels, formulas neutralised', async () => {
    const res = await exportCsv(owner, segmentId, {});
    expect((res.body as Buffer).toString('utf8').split('\r\n')).toHaveLength(3);
    const rows = rowsOf(res);
    expect(rows[0]).toEqual(COLUMNS.map((c) => msg(`segment.export.columns.${c}`)));
    expect(rows).toHaveLength(3);
    const today = nowInZone('Asia/Riyadh').date;
    expect(rows[1]).toEqual([
      'X-1', "'=1+1", '', 'Patient, Jr', 'سارة', 'محمد', 'أحمد', msg('segment.values.gender.female'), String(ageOn('1990-05-05', today)), '1990-05-05',
      "'+966500003001", '0500003002', 'x1@test.clinic', 'Riyadh', 'Saudi Arabia', 'SA', msg('segment.values.language.ar'), 'VIP; Ortho',
      msg('segment.values.referral_source.social_media'), '2026-01-16', '2026-09-01', '2', '250.00',
      msg('segment.values.yes'), msg('segment.values.no'), msg('segment.values.yes'), msg('segment.values.yes'),
    ]);
    expect(rows[2]).toEqual([
      'X-2', 'Omar', 'Ali', 'Saleh', '', '', '', msg('segment.values.gender.male'), '', '', '0500003003', '', '', '', '', '', msg('segment.values.language.en'),
      'vip', '', '2026-02-01', '', '0', '0.00', msg('segment.values.yes'), msg('segment.values.yes'), msg('segment.values.yes'), msg('segment.values.no'),
    ]);
  });

  it('heads the columns and labels the values in Arabic for an Arabic request', async () => {
    const rows = rowsOf(await exportCsv(owner, segmentId, {}, 'ar'));
    expect(rows[0]).toEqual(COLUMNS.map((c) => msg(`segment.export.columns.${c}`, 'ar')));
    expect(rows[1][7]).toBe(msg('segment.values.gender.female', 'ar'));
    expect(rows[1][16]).toBe(msg('segment.values.language.ar', 'ar'));
    expect(rows[1][18]).toBe(msg('segment.values.referral_source.social_media', 'ar'));
    expect(rows[1].slice(23)).toEqual(['yes', 'no', 'yes', 'yes'].map((v) => msg(`segment.values.${v}`, 'ar')));
  });

  it('keeps only the patients who agreed to marketing with marketing_only', async () => {
    const rows = rowsOf(await exportCsv(admin, segmentId, { marketing_only: true }));
    expect(rows.slice(1).map((r) => r[0])).toEqual(['X-1']);
    const all = rowsOf(await exportCsv(admin, segmentId, { marketing_only: false }));
    expect(all.slice(1).map((r) => r[0])).toEqual(['X-1', 'X-2']);
  });

  it('writes the header row alone for a segment nobody matches', async () => {
    const rows = rowsOf(await exportCsv(owner, emptySegmentId));
    expect(rows).toEqual([COLUMNS.map((c) => msg(`segment.export.columns.${c}`))]);
  });

  it('names an Arabic segment’s file in Arabic (with an ASCII fallback)', async () => {
    const res = await exportCsv(owner, arabicSegmentId);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain(`filename*=UTF-8''${encodeURIComponent(`segment-مرضى-vip-${nowInZone('Asia/Riyadh').date}.csv`)}`);
  });

  it('exports as many rows as the preview counts for the same filter (SC-008)', async () => {
    const preview = await request(app).post('/api/v1/segments/preview').set(bearer(owner)).send({ filters: VIP });
    const rows = rowsOf(await exportCsv(owner, segmentId));
    expect(rows.length - 1).toBe(preview.body.data.count);
  });

  it('refuses more rows than the cap (422 segment.export_too_large) and audits nothing for it', async () => {
    const replaced = jest.replaceProperty(SEGMENT_LIMITS, 'EXPORT_MAX_ROWS', 1);
    try {
      await settleAudit();
      const before = await prisma.auditLog.count({ where: { action: 'export' } });
      const res = await exportCsv(owner, segmentId);
      expect(res.status).toBe(422);
      expect(jsonOf(res).message).toBe(msgWith('segment.export_too_large', { max: 1 }));
      expect(await expectNoAudit({ action: 'export' })).toBe(before);
    } finally {
      replaced.restore();
    }
    // At the cap exactly it is allowed.
    const atCap = jest.replaceProperty(SEGMENT_LIMITS, 'EXPORT_MAX_ROWS', 2);
    try {
      expect((await exportCsv(owner, segmentId)).status).toBe(200);
    } finally {
      atCap.restore();
    }
  });

  it('records each export: who, which segment, the row count and the option (action export)', async () => {
    const adminUser = await prisma.user.findFirstOrThrow({ where: { organization_id: ctx.organizationId, first_name: 'admin' } });
    await settleAudit();
    const since = new Date();
    await exportCsv(admin, segmentId, { marketing_only: true });
    const entry = await waitForAudit({ action: 'export', entity_type: 'segment', entity_id: segmentId, user_id: adminUser.id, created_at: { gte: since } });
    expect(entry.changes).toEqual({ rows: { before: null, after: 1 }, marketing_only: { before: null, after: true } });
    expect(entry.organization_id).toBe(ctx.organizationId);
    expect(entry.description).toBe(`export segment ${segmentId}`);

    const all = new Date();
    await exportCsv(owner, segmentId);
    const second = await waitForAudit({ action: 'export', entity_id: segmentId, user_id: ctx.userId, created_at: { gte: all } });
    expect(second.changes).toEqual({ rows: { before: null, after: 2 }, marketing_only: { before: null, after: false } });
  });

  it('refuses a body other than { marketing_only: boolean } (422)', async () => {
    const wrongType = await exportCsv(owner, segmentId, { marketing_only: 'yes' });
    expect(wrongType.status).toBe(422);
    expect(fieldErrors(wrongType)).toEqual([{ field: 'marketing_only', message: msgWith('validation.invalid_value', { field: field('marketing_only') }) }]);
    const extra = await exportCsv(owner, segmentId, { marketing_only: true, columns: ['phone'] });
    expect(extra.status).toBe(422);
    expect(fieldErrors(extra)[0].field).toBe('body');
  });

  it('answers 404 for a deleted segment or another organisation’s, 422 for an id that is not one', async () => {
    const deleted = await prisma.savedSegment.create({
      data: { organization_id: ctx.organizationId, name: 'Deleted', filters: VIP, created_by: ctx.userId, deleted_at: new Date() },
    });
    const res = await exportCsv(owner, deleted.id);
    expect(res.status).toBe(404);
    expect(jsonOf(res).message).toBe(msg('segment.not_found'));
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'other-exp@test.clinic', phone: '+966500000055' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTX' } });
    const foreign = await prisma.savedSegment.create({ data: { organization_id: other.id, name: 'Foreign', filters: VIP, created_by: await staffOf(other.id, otherBranch.id) } });
    expect((await exportCsv(owner, foreign.id)).status).toBe(404);
    expect((await exportCsv(owner, 'not-a-uuid')).status).toBe(422);
  });

  it.each(['receptionist', 'doctor', 'assistant', 'accountant'] as const)('refuses the %s (403 — Segmentation Read)', async (slug) => {
    expect((await exportCsv(others[slug], segmentId)).status).toBe(403);
  });
});
