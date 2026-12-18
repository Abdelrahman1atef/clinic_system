import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, bearer, loginAs, type SeededContext, inOrg } from '../setup/auth';
import { addDays, nowInZone, parseDate } from '../../src/shared/time';
import { validateFilter } from '../../src/shared/segment-filters';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import * as realSegmentService from '../../src/modules/segment/segment.service';
import { runCampaignTick } from '../../src/modules/campaign/campaign.runner';

/**
 * 024 T042 (MVP v1.19 §14 rules 7, 10–12, 14–15; SC-008, §21 Segmentation #1–#3): one filter, one population — the
 * preview's count (`POST /segments/preview`), the saved segment's evaluation (`GET /segments/:id`), the export's rows
 * (`POST /segments/:id/export`) and the matched recipients of a campaign started by `runCampaignTick` are the same number
 * and the same patients; the export's *marketing only* rows are the preview's `opted_in`; the dry run's `eligible` on each
 * channel is the preview's marketing reach on it, and the campaign's start stores exactly that audience.
 *
 * The filter is chosen so that its result cannot move between the request's moment and the campaign's start (tomorrow
 * 10:00 in Riyadh, inside the marketing window): text, an age range far from every patient's birthday, completed visits
 * and the open balance. The service-level preview evaluated at the start's own moment is compared too.
 */

const ORG_ZONE = 'Asia/Riyadh';

const FILTERS = {
  logic: 'AND',
  conditions: [
    { field: 'tags', operator: 'contains', value: 'autumn' },
    { field: 'age', operator: 'between', value: [18, 90] },
    { field: 'city', operator: 'in', value: ['Riyadh', 'Jeddah'] },
    { field: 'total_visits', operator: 'lte', value: 5 },
    { field: 'outstanding_balance', operator: 'lt', value: 1000 },
  ],
};

/** Reads the response as raw bytes (the export is a file). */
const binary = (res: request.Response, callback: (err: Error | null, body: Buffer) => void) => {
  const stream = res as unknown as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  stream.on('end', () => callback(null, Buffer.concat(chunks)));
};

/** The CSV's records (CRLF outside quotes ends one), header first; the byte-order mark removed. */
const recordsOf = (body: Buffer): string[][] => {
  const text = body.subarray(3).toString('utf8');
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

type Channel = 'whatsapp' | 'sms' | 'email';

describe('one filter, one moment: preview = segment = export = campaign (SC-008)', () => {
  let ctx: SeededContext;
  // 028: the suite runs as clinic_app - this module is called outside a request, so it runs as the seeded organisation.
  const segmentService = inOrg(() => ctx.organizationId, realSegmentService);
  let owner: string;
  let segmentId: string;
  let counter = 0;

  type Data = Partial<{
    date_of_birth: string | null; city: string | null; tags: string[]; phone: string; whatsapp_number: string | null; email: string | null;
    status: 'active' | 'inactive' | 'deceased'; preferred_language: string; first_name_ar: string; last_name_ar: string;
  }>;
  type Flags = Partial<Record<'whatsapp_opt_in' | 'sms_opt_in' | 'email_opt_in' | 'marketing_opt_in', boolean>>;

  /** A patient matching every condition unless `data` says otherwise; `consent` null = no record (the defaults). */
  const createPatient = async (number: string, consent: Flags | null, data: Data = {}, branchId?: string) => {
    counter += 1;
    const { date_of_birth = '1980-06-15', ...rest } = data;
    const row = await prisma.patient.create({
      data: {
        branch_id: branchId ?? ctx.branchId,
        patient_number: number,
        first_name: `First${number}`,
        last_name: 'Patient',
        phone: `+9665002${String(10_000 + counter).slice(-5)}`,
        gender: 'female',
        city: 'Riyadh',
        tags: ['autumn'],
        ...rest,
        date_of_birth: date_of_birth ? parseDate(date_of_birth) : null,
      },
    });
    if (consent) await prisma.marketingConsent.create({ data: { patient_id: row.id, ...consent } });
    return row.id;
  };

  const completedVisits = async (patientId: string, count: number) => {
    for (let i = 0; i < count; i++) {
      counter += 1;
      await prisma.encounter.create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, created_by: ctx.userId, encounter_number: `ENC-CONS-${counter}`,
          encounter_date: parseDate('2026-06-01'), status: 'completed',
        },
      });
    }
  };

  const openInvoice = (patientId: string, patient_balance: number) =>
    prisma.invoice.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patientId, invoice_date: parseDate('2026-06-01'), created_by: ctx.userId,
        status: 'issued', patient_balance, balance: patient_balance,
      },
    });

  const exportCsv = (body: Record<string, unknown> = {}) =>
    request(app).post(`/api/v1/segments/${segmentId}/export`).set(bearer(owner)).buffer(true).parse(binary).send(body);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId);
    owner = await loginAs(app);

    // Matched (8): every marketing state a campaign meets.
    await createPatient('A-1', { marketing_opt_in: true }, { email: 'a1@test.clinic' });
    await createPatient('A-2', { marketing_opt_in: true, whatsapp_opt_in: false }, { email: 'a2@test.clinic', city: ' jeddah ' });
    // A WhatsApp number that cannot be made canonical (no WhatsApp), no e-mail (no e-mail): SMS only.
    await createPatient('A-3', { marketing_opt_in: true }, { whatsapp_number: '12345' });
    await createPatient('A-4', null, { email: 'a4@test.clinic' });
    await createPatient('A-5', { marketing_opt_in: false }, { email: 'a5@test.clinic' });
    await createPatient('A-6', { marketing_opt_in: true, sms_opt_in: false }, { email: 'a6@test.clinic' });
    await createPatient('A-7', { marketing_opt_in: true }, { email: 'a7@test.clinic', preferred_language: 'en', first_name_ar: 'منى', last_name_ar: 'سالم' });
    const a8 = await createPatient('A-8', { marketing_opt_in: true }, { tags: ['Autumn', 'VIP'] });
    await completedVisits(a8, 2);
    await openInvoice(a8, 250);

    // Active but not matched: another city, no city, no date of birth (§21 #2), too young, too many visits, too large a balance, no tag.
    await createPatient('N-1', { marketing_opt_in: true }, { city: 'Dammam' });
    await createPatient('N-2', { marketing_opt_in: true }, { city: null });
    await createPatient('N-3', { marketing_opt_in: true }, { date_of_birth: null });
    await createPatient('N-4', { marketing_opt_in: true }, { date_of_birth: '2016-06-15' });
    await completedVisits(await createPatient('N-5', { marketing_opt_in: true }), 6);
    await openInvoice(await createPatient('N-6', { marketing_opt_in: true }), 1500);
    await createPatient('N-7', { marketing_opt_in: true }, { tags: ['spring'] });

    // §21 #1: inactive and deceased patients matching every condition, with marketing consent — and another organisation's.
    await createPatient('I-1', { marketing_opt_in: true }, { status: 'inactive', email: 'i1@test.clinic' });
    await createPatient('D-1', { marketing_opt_in: true }, { status: 'deceased', email: 'd1@test.clinic' });
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'other-cons@test.clinic', phone: '+966500000066' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTHER' } });
    await createPatient('A-1', { marketing_opt_in: true }, { email: 'o1@test.clinic' }, otherBranch.id);

    const saved = await request(app).post('/api/v1/segments').set(bearer(owner)).send({ name: 'Autumn list', filters: FILTERS });
    expect(saved.status).toBe(201);
    segmentId = saved.body.data.id;
  });
  afterAll(disconnectDb);

  it('counts, lists, exports and starts a campaign for the same patients', async () => {
    const MATCHED = ['A-1', 'A-2', 'A-3', 'A-4', 'A-5', 'A-6', 'A-7', 'A-8'];

    // The preview.
    const preview = await request(app).post('/api/v1/segments/preview').set(bearer(owner)).send({ filters: FILTERS });
    expect(preview.status).toBe(200);
    const { count, marketing, sample } = preview.body.data as { count: number; marketing: Record<'opted_in' | Channel, number>; sample: { patient_number: string }[] };
    expect(count).toBe(MATCHED.length);
    expect(sample.map((p) => p.patient_number)).toEqual(MATCHED);
    expect(marketing).toEqual({ opted_in: 6, whatsapp: 4, sms: 5, email: 4 });

    // The saved segment: counted when saved and when opened.
    const opened = await request(app).get(`/api/v1/segments/${segmentId}`).set(bearer(owner));
    expect(opened.status).toBe(200);
    expect(opened.body.data).toMatchObject({ patient_count: count, patients: { total: count }, marketing });

    // The export: one row per matched patient, the same patients; marketing only = the preview's opted_in.
    const file = await exportCsv();
    expect(file.status).toBe(200);
    const rows = recordsOf(file.body as Buffer).slice(1);
    expect(rows).toHaveLength(count);
    expect(rows.map((r) => r[0])).toEqual(MATCHED);
    const marketingOnly = recordsOf((await exportCsv({ marketing_only: true })).body as Buffer).slice(1);
    expect(marketingOnly).toHaveLength(marketing.opted_in);

    // The dry run on each channel: everyone matched, the eligible ones = the preview's reach on that channel.
    const audiences = {} as Record<Channel, { matched: number; eligible: number; excluded: Record<string, number> }>;
    for (const channel of ['whatsapp', 'sms', 'email'] as const) {
      const res = await request(app)
        .post(`/api/v1/segments/${segmentId}/send-message/preview`)
        .set(bearer(owner))
        .send({ channel, content: { en: { body: 'Our offer', subject: 'Offer' } } });
      expect(res.status).toBe(200);
      audiences[channel] = res.body.data.audience;
      expect(audiences[channel].matched).toBe(count);
      expect(audiences[channel].eligible).toBe(marketing[channel]);
      expect(audiences[channel].eligible + Object.values(audiences[channel].excluded).reduce((a, b) => a + b, 0)).toBe(count);
    }

    // A campaign on SMS starting tomorrow at 10:00 in the clinic's zone (inside the marketing window).
    const start = new Date(`${addDays(nowInZone(ORG_ZONE).date, 1)}T07:00:00.000Z`);
    const created = await request(app)
      .post(`/api/v1/segments/${segmentId}/send-message`)
      .set(bearer(owner))
      .send({ name: 'Autumn offer', channel: 'sms', content: { en: { body: 'Offer for {{patient_first_name}}' }, ar: { body: 'عرض {{patient_first_name}}' } }, start_at: start.toISOString() });
    expect(created.status).toBe(201);
    const campaignId = created.body.data.id as string;

    // The same filter evaluated at the start's own moment says the same.
    const checked = validateFilter(FILTERS);
    if (!checked.ok) throw new Error('invalid filter in the test');
    const atStart = await segmentService.preview(ctx.organizationId, checked.filter, start);
    expect(atStart.count).toBe(count);
    expect(atStart.marketing).toEqual(marketing);

    expect(await runCampaignTick(start, { rate: 0 })).toMatchObject({ started: 1, cancelled: 0 });
    const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    expect(campaign).toMatchObject({ status: 'sending', matched_count: count, eligible_count: marketing.sms, excluded_counts: audiences.sms.excluded });

    // Its recipients are exactly the exported patients; the pending ones are the SMS reach.
    const recipients = await prisma.campaignRecipient.findMany({
      where: { campaign_id: campaignId }, select: { status: true, patient: { select: { patient_number: true } } }, orderBy: { patient: { patient_number: 'asc' } },
    });
    expect(recipients.map((r) => r.patient.patient_number)).toEqual(rows.map((r) => r[0]));
    expect(recipients.filter((r) => r.status === 'pending')).toHaveLength(marketing.sms);

    // Released, every eligible recipient gets one message — and nobody else (§21 #1, #3).
    expect(await runCampaignTick(new Date(start.getTime() + 60_000), { rate: 100 })).toMatchObject({ released: marketing.sms, excluded: 0, completed: 1 });
    const messages = await prisma.message.findMany({ where: { campaign_id: campaignId }, select: { patient: { select: { patient_number: true, status: true } } } });
    expect(messages).toHaveLength(marketing.sms);
    expect(messages.map((m) => m.patient.patient_number).sort()).toEqual(['A-1', 'A-2', 'A-3', 'A-7', 'A-8']);
    expect(messages.every((m) => m.patient.status === 'active')).toBe(true);
  });
});
