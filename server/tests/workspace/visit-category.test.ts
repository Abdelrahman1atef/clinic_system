import fs from 'fs';
import { putFresh } from '../setup/fresh-put';
import path from 'path';
import request from 'supertest';
import { randomUUID } from 'crypto';
import type { $Enums } from '@prisma/client';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { parseDate } from '../../src/shared/time';
import { visitCategoryFor, type VisitHistoryEntry } from '../../src/shared/visit-category';
import { cancelVisit, createAppointment, dayFromToday, seedCycleContext, startVisit, today, type CycleContext } from '../cycle/fixtures';

interface ReferenceCase {
  name: string;
  provider_id: string;
  day: string;
  time_zone: string;
  window_days: number;
  exclude_encounter_id?: string;
  /** 052 (MVP v1.50 §9 rule 23): the clinic's free follow-ups — absent / null = no limit. */
  free_follow_ups?: number | null;
  encounters: VisitHistoryEntry[];
  expected: unknown;
}

const reference = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/visit-category-reference.json'), 'utf8')) as { cases: ReferenceCase[] };

/**
 * 021 US20 (FR-122–FR-127; MVP v1.16 §9 rules 23–24, §8 rules 18 and 20, §5 `follow_up_window_days`; research R35):
 * a visit is a follow-up when the patient had a completed new consultation with the same provider within the
 * organisation's window (inclusive, organisation time zone) whose case was not closed; otherwise a new consultation.
 * The category is fixed on the visit when it starts. *Treatment finished* closes the case.
 */
describe('visit category rule (shared/visit-category.ts) — reference cases', () => {
  it.each(reference.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(
      visitCategoryFor({
        provider_id: c.provider_id,
        day: c.day,
        timeZone: c.time_zone,
        windowDays: c.window_days,
        encounters: c.encounters,
        excludeEncounterId: c.exclude_encounter_id ?? null,
        freeFollowUps: c.free_follow_ups ?? null,
      })
    ).toEqual(c.expected);
  });

  it('052: every case written before v1.50 answers the same with no limit, and the same as without the setting', () => {
    for (const c of reference.cases.filter((x) => x.free_follow_ups === undefined)) {
      const input = { provider_id: c.provider_id, day: c.day, timeZone: c.time_zone, windowDays: c.window_days, encounters: c.encounters, excludeEncounterId: c.exclude_encounter_id ?? null };
      expect(visitCategoryFor({ ...input, freeFollowUps: null })).toEqual(visitCategoryFor(input));
    }
  });
});

describe('visit category API', () => {
  let ctx: CycleContext;
  let assistantToken: string;
  let adminToken: string;
  let seq = 0;
  let slot = 0;
  const nextStart = () => `${String(7 + Math.floor(slot / 4)).padStart(2, '0')}:${String((slot++ % 4) * 15).padStart(2, '0')}`;

  const newPatient = async (label: string) => {
    seq += 1;
    return (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-VC-${seq}`, first_name: label, last_name: 'Patient', phone: `+96650001${String(1000 + seq)}` },
      })
    ).id;
  };

  /** A past visit written straight to the database, at noon (Riyadh) of the given day. */
  const pastVisit = async (opts: {
    patientId: string;
    daysAgo: number;
    providerId?: string;
    category?: $Enums.VisitCategory;
    status?: $Enums.EncounterStatus;
    caseClosed?: boolean;
    followUpDate?: string | null;
  }) => {
    seq += 1;
    const day = dayFromToday(-opts.daysAgo);
    return prisma.encounter.create({
      data: {
        branch_id: ctx.branchId,
        patient_id: opts.patientId,
        provider_id: opts.providerId ?? ctx.doctor.id,
        created_by: opts.providerId ?? ctx.doctor.id,
        encounter_number: `ENC-VC-${seq}`,
        encounter_date: parseDate(day),
        start_time: new Date(`${day}T09:00:00.000Z`),
        end_time: opts.status === 'in_progress' ? null : new Date(`${day}T09:30:00.000Z`),
        chief_complaint: 'Pain',
        status: opts.status ?? 'completed',
        visit_category: opts.category ?? 'new_consultation',
        case_closed: opts.caseClosed ?? false,
        follow_up_needed: !!opts.followUpDate,
        follow_up_date: opts.followUpDate ? parseDate(opts.followUpDate) : null,
      },
    });
  };

  const categoryOf = (token: string, query: Record<string, string>) =>
    request(app).get('/api/v1/appointments/visit-category').query(query).set(bearer(token));

  // `/case` reads the encounter's version like every other guarded write (the controller passes `expectedVersion(req.body)`).
  const setCase = (id: string, body: Record<string, unknown>, token = ctx.doctor.token) =>
    putFresh(app, `/api/v1/encounters/${id}/case`, token, body, `/api/v1/encounters/${id}`);
  /**
   * The refusals this suite is about - a malformed id, a visit the caller cannot see, a role without the grant - are asked before any version can be
   * read, so these cases send a syntactically valid one and let the route answer for itself.
   */
  const setCaseUnread = (id: string, body: Record<string, unknown>, token = ctx.doctor.token) =>
    request(app).put(`/api/v1/encounters/${id}/case`).set(bearer(token)).send({ ...body, expected_updated_at: new Date(0).toISOString() });

  const setWindow = (days: unknown, token = ctx.ownerToken) =>
    request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(token)).send({ follow_up_window_days: days });

  /** Starts the doctor's visit from a checked-in appointment of today. */
  const visitToday = async (patientId: string, providerId = ctx.doctor.id, token = ctx.doctor.token) => {
    const appointment = await createAppointment(ctx, { status: 'checked_in', patientId, providerId, startTime: nextStart() });
    return (await startVisit(app, token, { appointment_id: appointment.id })) as unknown as { id: string; visit_category: string; appointment_id: string };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    assistantToken = (await createUserWithRoles(app, ctx, ['assistant'])).token;
    adminToken = (await createUserWithRoles(app, ctx, ['admin'])).token;
    // A slot every day of the week for the walk-in visits (their appointment takes the provider's slot length).
    for (const day of [0, 1, 2, 3, 4, 5, 6]) {
      await prisma.providerSchedule.create({ data: { user_id: ctx.doctor.id, branch_id: ctx.branchId, day_of_week: day, start_time: '00:00', end_time: '23:59', slot_duration: 20 } });
    }
  });
  afterAll(disconnectDb);

  describe('POST /encounters stores the category once (FR-123, FR-124)', () => {
    it('a visit with the same doctor 5 days after a completed consultation starts as a follow-up', async () => {
      const patientId = await newPatient('Same');
      await pastVisit({ patientId, daysAgo: 5 });
      const visit = await visitToday(patientId);
      expect(visit.visit_category).toBe('follow_up');
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).visit_category).toBe('follow_up');
      const read = await request(app).get(`/api/v1/encounters/${visit.id}`).set(bearer(ctx.doctor.token));
      expect(read.body.data).toMatchObject({ visit_category: 'follow_up', case_closed: false, case_closed_at: null, case_closed_by: null });
    });

    it('another doctor sees the same patient as a new consultation', async () => {
      const patientId = await newPatient('Other');
      await pastVisit({ patientId, daysAgo: 5 });
      const visit = await visitToday(patientId, ctx.otherDoctor.id, ctx.otherDoctor.token);
      expect(visit.visit_category).toBe('new_consultation');
    });

    it('a first visit, and a visit after the window, are new consultations', async () => {
      const first = await newPatient('First');
      expect((await visitToday(first)).visit_category).toBe('new_consultation');
      const late = await newPatient('Late');
      await pastVisit({ patientId: late, daysAgo: 15 });
      expect((await visitToday(late)).visit_category).toBe('new_consultation');
    });

    it('a walk-in visit gets its category in the same transaction as its appointment', async () => {
      const patientId = await newPatient('Walkin');
      await pastVisit({ patientId, daysAgo: 3 });
      const visit = (await startVisit(app, ctx.doctor.token, { patient_id: patientId, appointment_type: 'emergency' })) as unknown as { id: string; visit_category: string };
      // FR-123: an emergency keeps its type for colour but is categorised by the same rule.
      expect(visit.visit_category).toBe('follow_up');
    });

    it('a cancelled consultation never counts', async () => {
      const patientId = await newPatient('Cancelled');
      await pastVisit({ patientId, daysAgo: 4, status: 'cancelled' });
      expect((await visitToday(patientId)).visit_category).toBe('new_consultation');
    });

    it('a visit started as a follow-up keeps its category when the window changes later (acceptance scenario 5)', async () => {
      const patientId = await newPatient('Frozen');
      await pastVisit({ patientId, daysAgo: 5 });
      const visit = await visitToday(patientId);
      expect(visit.visit_category).toBe('follow_up');
      try {
        expect((await setWindow(1)).status).toBe(200);
        const read = await request(app).get(`/api/v1/encounters/${visit.id}`).set(bearer(ctx.doctor.token));
        expect(read.body.data.visit_category).toBe('follow_up');
        // The rule now answers differently for the same pair — only new visits see it.
        expect((await categoryOf(ctx.receptionist.token, { patient_id: patientId, provider_id: ctx.doctor.id })).body.data.category).toBe('new_consultation');
      } finally {
        await setWindow(14);
      }
    });
  });

  describe('GET /appointments/visit-category (MVP v1.16 §8 rule 20)', () => {
    it('answers the category, the anchoring consultation, the follow-ups since it, the last follow-up date and the window', async () => {
      const patientId = await newPatient('Count');
      const consultation = await pastVisit({ patientId, daysAgo: 10, followUpDate: dayFromToday(-7) });
      await pastVisit({ patientId, daysAgo: 7, category: 'follow_up', followUpDate: dayFromToday(-3) });
      await pastVisit({ patientId, daysAgo: 3, category: 'follow_up', followUpDate: dayFromToday(4) });
      await pastVisit({ patientId, daysAgo: 2, category: 'follow_up', status: 'cancelled' });

      const res = await categoryOf(ctx.receptionist.token, { patient_id: patientId, provider_id: ctx.doctor.id });
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        category: 'follow_up',
        // 054: the anchor is an arrival (a visit without an appointment reads as one, by its own id); the basis says why.
        anchor: { appointment_id: consultation.id, date: dayFromToday(-10) },
        follow_up_basis: expect.objectContaining({ reason: 'in_window', used: 2, allowed: null }),
        follow_ups_since: 2,
        last_follow_up_date: dayFromToday(4),
        window_days: 14,
        // 052 (MVP v1.50 §9 rule 23): the shared test clinic existed before v1.50 — no limit.
        free_follow_ups: null,
        consultation_fee: expect.any(String),
        // 039 (MVP v1.35 §8 rule 22): the clinic collects before the waiting room (on by default).
        checkin_payment_required: true,
      });
    });

    it('037: carries the consultation fee of the answered category (the doctor\'s own fee, else the clinic default)', async () => {
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
      try {
        const fresh = await newPatient('FeeNew');
        expect((await categoryOf(ctx.receptionist.token, { patient_id: fresh, provider_id: ctx.doctor.id })).body.data).toMatchObject({
          category: 'new_consultation',
          consultation_fee: '200.00',
        });
        const returning = await newPatient('FeeFollow');
        await pastVisit({ patientId: returning, daysAgo: 3 });
        expect((await categoryOf(ctx.receptionist.token, { patient_id: returning, provider_id: ctx.doctor.id })).body.data).toMatchObject({
          category: 'follow_up',
          consultation_fee: '0.00',
        });
      } finally {
        await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: null, follow_up_fee: null } });
      }
    });

    it('the window is inclusive: day N is a follow-up, day N + 1 a new consultation; the date defaults to today', async () => {
      const patientId = await newPatient('Edge');
      await pastVisit({ patientId, daysAgo: 0 });
      const q = (date?: string) => categoryOf(ctx.receptionist.token, { patient_id: patientId, provider_id: ctx.doctor.id, ...(date ? { date } : {}) });
      expect((await q()).body.data.category).toBe('follow_up');
      expect((await q(dayFromToday(14))).body.data.category).toBe('follow_up');
      const after = await q(dayFromToday(15));
      expect(after.body.data).toEqual({
        category: 'new_consultation', anchor: null, follow_up_basis: expect.objectContaining({ reason: 'window_passed' }), follow_ups_since: 0, last_follow_up_date: null, window_days: 14, free_follow_ups: null, consultation_fee: expect.any(String),
        checkin_payment_required: true,
      });
    });

    it('validates the query: patient and provider required, a date', async () => {
      expect((await categoryOf(ctx.receptionist.token, { provider_id: ctx.doctor.id })).status).toBe(400);
      expect((await categoryOf(ctx.receptionist.token, { patient_id: ctx.patientId })).status).toBe(400);
      expect((await categoryOf(ctx.receptionist.token, { patient_id: 'x', provider_id: ctx.doctor.id })).status).toBe(400);
      expect((await categoryOf(ctx.receptionist.token, { patient_id: ctx.patientId, provider_id: ctx.doctor.id, date: '20/10/2026' })).status).toBe(400);
    });

    it('answers 404 for a patient or provider outside the organisation', async () => {
      const unknownPatient = await categoryOf(ctx.receptionist.token, { patient_id: randomUUID(), provider_id: ctx.doctor.id });
      expect(unknownPatient.status).toBe(404);
      expect(unknownPatient.body.message).toBe(msg('errors.patient_not_found'));
      const unknownProvider = await categoryOf(ctx.receptionist.token, { patient_id: ctx.patientId, provider_id: randomUUID() });
      expect(unknownProvider.status).toBe(404);
      expect(unknownProvider.body.message).toBe(msg('errors.provider_not_found'));
    });

    it('needs Appointments Read; own scope (a doctor) only answers for themselves', async () => {
      const query = { patient_id: ctx.patientId, provider_id: ctx.doctor.id };
      expect((await categoryOf(ctx.accountant.token, query)).status).toBe(403);
      expect((await categoryOf(ctx.doctor.token, query)).status).toBe(200);
      expect((await categoryOf(ctx.otherDoctor.token, query)).status).toBe(404);
      expect((await categoryOf(assistantToken, query)).status).toBe(404);
      expect((await categoryOf(ctx.ownerToken, query)).status).toBe(200);
      expect((await request(app).get('/api/v1/appointments/visit-category').query(query)).status).toBe(401);
    });
  });

  describe('PUT /encounters/:id/case — Treatment finished (MVP v1.16 §9 rule 24, FR-125)', () => {
    it('closes the case on a completed consultation: the next visit within the window is a new consultation; clearing reopens it', async () => {
      const patientId = await newPatient('Closed');
      const consultation = await pastVisit({ patientId, daysAgo: 4 });
      const query = { patient_id: patientId, provider_id: ctx.doctor.id };

      const closed = await setCase(consultation.id, { closed: true });
      expect(closed.status).toBe(200);
      expect(closed.body.message).toBe(msg('encounter.case_closed'));
      expect(closed.body.data).toMatchObject({ id: consultation.id, status: 'completed', case_closed: true, case_closed_by: ctx.doctor.id });
      expect(closed.body.data.case_closed_at).toEqual(expect.any(String));
      expect((await categoryOf(ctx.receptionist.token, query)).body.data.category).toBe('new_consultation');

      const cleared = await setCase(consultation.id, { closed: false });
      expect(cleared.status).toBe(200);
      expect(cleared.body.message).toBe(msg('encounter.case_reopened'));
      expect(cleared.body.data).toMatchObject({ case_closed: false, case_closed_at: null, case_closed_by: null });
      expect((await categoryOf(ctx.receptionist.token, query)).body.data.category).toBe('follow_up');
    });

    it('works on an in-progress visit, and a case closed on a follow-up ends the window too', async () => {
      const patientId = await newPatient('InChair');
      await pastVisit({ patientId, daysAgo: 6 });
      const visit = await visitToday(patientId);
      expect(visit.visit_category).toBe('follow_up');
      const res = await setCase(visit.id, { closed: true });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ status: 'in_progress', case_closed: true });
      expect((await categoryOf(ctx.receptionist.token, { patient_id: patientId, provider_id: ctx.doctor.id, date: dayFromToday(1) })).body.data.category).toBe('new_consultation');
    });

    it('refuses a cancelled visit with 409 encounter.cancelled (en and ar)', async () => {
      const patientId = await newPatient('CancelCase');
      const visit = await visitToday(patientId);
      expect((await cancelVisit(app, ctx.doctor.token, visit.id)).status).toBe(200);
      const res = await setCase(visit.id, { closed: true });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('encounter.cancelled'));
      const arabic = await putFresh(app, `/api/v1/encounters/${visit.id}/case`, ctx.doctor.token, { closed: true }, `/api/v1/encounters/${visit.id}`, { 'Accept-Language': 'ar' });
      expect(arabic.body.message).toBe(msg('encounter.cancelled', 'ar'));
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).case_closed).toBe(false);
    });

    it('validates the body: `closed` is a boolean', async () => {
      const patientId = await newPatient('Validate');
      const consultation = await pastVisit({ patientId, daysAgo: 2 });
      expect((await setCase(consultation.id, {})).status).toBe(400);
      expect((await setCase(consultation.id, { closed: 'yes' })).status).toBe(400);
      expect((await setCase(consultation.id, { closed: null })).status).toBe(400);
      expect((await setCaseUnread('not-a-uuid', { closed: true })).status).toBe(400);
    });

    it("follows the Encounters Update scope: 404 on another doctor's visit, 403 without the grant, full scope everywhere", async () => {
      const patientId = await newPatient('Scope');
      const consultation = await pastVisit({ patientId, daysAgo: 2 });
      expect((await setCaseUnread(consultation.id, { closed: true }, ctx.otherDoctor.token)).status).toBe(404);
      expect((await setCaseUnread(randomUUID(), { closed: true })).status).toBe(404);
      for (const token of [ctx.receptionist.token, ctx.accountant.token, assistantToken]) {
        expect((await setCaseUnread(consultation.id, { closed: true }, token)).status).toBe(403);
      }
      const owner = await setCase(consultation.id, { closed: true }, ctx.ownerToken);
      expect(owner.status).toBe(200);
      expect(owner.body.data.case_closed_by).toBe(ctx.userId);
      expect((await request(app).put(`/api/v1/encounters/${consultation.id}/case`).send({ closed: true })).status).toBe(401);
    });

    it('is audited as an update of the encounter with who and when', async () => {
      const patientId = await newPatient('Audit');
      const consultation = await pastVisit({ patientId, daysAgo: 1 });
      expect((await setCase(consultation.id, { closed: true })).status).toBe(200);
      const entry = await waitForAudit({ action: 'update', entity_type: 'encounter', entity_id: consultation.id, user_id: ctx.doctor.id });
      expect(entry.changes).toMatchObject({
        case_closed: { before: false, after: true },
        case_closed_by: { before: null, after: ctx.doctor.id },
      });
      expect(entry.changes).not.toHaveProperty('status');
      expect(entry.changes).not.toHaveProperty('visit_category');
    });
  });

  describe('Today board cards (MVP v1.16 §8 rule 18)', () => {
    it('carry the rule for the day before the visit starts, and the fixed category once it has', async () => {
      const followUp = await newPatient('BoardFollow');
      await pastVisit({ patientId: followUp, daysAgo: 8 });
      await pastVisit({ patientId: followUp, daysAgo: 4, category: 'follow_up' });
      const waiting = await createAppointment(ctx, { status: 'checked_in', patientId: followUp, startTime: '18:00' });

      const fresh = await newPatient('BoardNew');
      const scheduled = await createAppointment(ctx, { status: 'scheduled', patientId: fresh, startTime: '18:15' });

      // A started visit keeps what was fixed on it, even when the rule would now say otherwise.
      const started = await newPatient('BoardStarted');
      const chair = await createAppointment(ctx, { status: 'checked_in', patientId: started, startTime: '18:30' });
      const visit = await startVisit(app, ctx.doctor.token, { appointment_id: chair.id });
      await prisma.encounter.update({ where: { id: visit.id }, data: { visit_category: 'follow_up' } });

      const res = await request(app).get('/api/v1/appointments/today').set(bearer(ctx.receptionist.token));
      expect(res.status).toBe(200);
      const cards = res.body.data.cards as { appointment: { id: string }; visit_category: string | null; follow_ups_since_consultation: number }[];
      const cardOf = (id: string) => cards.find((c) => c.appointment.id === id);
      expect(cardOf(waiting.id)).toMatchObject({ visit_category: 'follow_up', follow_ups_since_consultation: 1 });
      expect(cardOf(scheduled.id)).toMatchObject({ visit_category: 'new_consultation', follow_ups_since_consultation: 0 });
      expect(cardOf(chair.id)).toMatchObject({ visit_category: 'follow_up', follow_ups_since_consultation: 0 });
      expect(today()).toBe(res.body.data.date);
    });
  });

  describe('PUT /organizations/:id — follow_up_window_days (FR-122, MVP v1.16 §5)', () => {
    it('accepts 1–365 and returns the value', async () => {
      try {
        for (const days of [1, 365, 30]) {
          const res = await setWindow(days);
          expect(res.status).toBe(200);
          expect(res.body.data.follow_up_window_days).toBe(days);
        }
        const read = await request(app).get(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(ctx.ownerToken));
        expect(read.body.data.follow_up_window_days).toBe(30);
      } finally {
        await setWindow(14);
      }
    });

    it('refuses anything else with the 400 envelope and stores nothing', async () => {
      for (const days of [0, 366, -3, 1.5, 'two weeks', null, true]) {
        const res = await setWindow(days);
        expect([JSON.stringify(days), res.status]).toEqual([JSON.stringify(days), 400]);
        expect(res.body.error).toEqual([{ field: 'follow_up_window_days', message: expect.any(String) }]);
      }
      expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).follow_up_window_days).toBe(14);
    });

    it('needs Organization Write (the Owner)', async () => {
      expect((await setWindow(20, adminToken)).status).toBe(403);
      expect((await setWindow(20, ctx.doctor.token)).status).toBe(403);
    });
  });

  describe('free follow-ups in the window (052, MVP v1.50 §5, §9 rule 23 — Allowance)', () => {
    const setAllowance = (value: unknown, token = ctx.ownerToken) =>
      request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(token)).send({ free_follow_ups: value });
    const noLimit = () => prisma.organization.update({ where: { id: ctx.organizationId }, data: { free_follow_ups: null } });

    it('the shared test clinic existed before v1.50: no limit (NULL), as every clinic upgraded by the migration', async () => {
      expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).free_follow_ups).toBeNull();
    });

    it('PUT accepts 1–20 and null (no limit); refuses 0, 21, fractions, text and booleans with the 400 envelope', async () => {
      try {
        for (const value of [1, 20, 3]) {
          const res = await setAllowance(value);
          expect(res.status).toBe(200);
          expect(res.body.data.free_follow_ups).toBe(value);
        }
        for (const value of [0, 21, -1, 1.5, 'x', '', true]) {
          const res = await setAllowance(value);
          expect([JSON.stringify(value), res.status]).toEqual([JSON.stringify(value), 400]);
          expect(res.body.error).toEqual([{ field: 'free_follow_ups', message: expect.any(String) }]);
        }
        expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).free_follow_ups).toBe(3);
        const cleared = await setAllowance(null);
        expect(cleared.status).toBe(200);
        expect(cleared.body.data.free_follow_ups).toBeNull();
      } finally {
        await noLimit();
      }
    });

    it('needs Organization Write (the Owner) and is audited as an update of the organisation', async () => {
      expect((await setAllowance(1, adminToken)).status).toBe(403);
      expect((await setAllowance(1, ctx.doctor.token)).status).toBe(403);
      try {
        expect((await setAllowance(2)).status).toBe(200);
        const entry = await waitForAudit({
          action: 'update', entity_type: 'organization', entity_id: ctx.organizationId, user_id: ctx.userId, changes: { path: ['free_follow_ups', 'after'], equals: 2 },
        });
        expect(entry.changes).toMatchObject({ free_follow_ups: { before: null, after: 2 } });
      } finally {
        await noLimit();
      }
    });

    it('one free follow-up: a review uses it — the answer, the new visit and the board card are a new consultation', async () => {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { free_follow_ups: 1 } });
      try {
        const patientId = await newPatient('AllowanceUsed');
        await pastVisit({ patientId, daysAgo: 8 });
        await pastVisit({ patientId, daysAgo: 4, category: 'follow_up' });
        const answer = await categoryOf(ctx.receptionist.token, { patient_id: patientId, provider_id: ctx.doctor.id });
        expect(answer.body.data).toMatchObject({ category: 'new_consultation', anchor: null, follow_ups_since: 0, free_follow_ups: 1 });

        const waiting = await createAppointment(ctx, { status: 'checked_in', patientId, startTime: nextStart() });
        const card = ((await request(app).get('/api/v1/appointments/today').set(bearer(ctx.receptionist.token))).body.data.cards as {
          appointment: { id: string }; visit_category: string;
        }[]).find((c) => c.appointment.id === waiting.id);
        expect(card?.visit_category).toBe('new_consultation');

        const visit = (await startVisit(app, ctx.doctor.token, { appointment_id: waiting.id })) as unknown as { visit_category: string };
        expect(visit.visit_category).toBe('new_consultation');
      } finally {
        await noLimit();
      }
    });

    it('a treatment session (a completed service) never uses the allowance; a cancelled service does', async () => {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { free_follow_ups: 1 } });
      try {
        const patientId = await newPatient('AllowanceSession');
        await pastVisit({ patientId, daysAgo: 8 });
        const session = await pastVisit({ patientId, daysAgo: 4, category: 'follow_up' });
        const procedure = await prisma.procedure.create({
          data: { encounter_id: session.id, patient_id: patientId, provider_id: ctx.doctor.id, name: 'Filling', unit_price: 100, total_price: 100 },
        });
        const query = { patient_id: patientId, provider_id: ctx.doctor.id };
        expect((await categoryOf(ctx.receptionist.token, query)).body.data).toMatchObject({ category: 'follow_up', follow_ups_since: 1 });

        // A service cancelled on that visit leaves it a review: the allowance is used.
        await prisma.procedure.update({ where: { id: procedure.id }, data: { status: 'cancelled' } });
        expect((await categoryOf(ctx.receptionist.token, query)).body.data.category).toBe('new_consultation');
      } finally {
        await noLimit();
      }
    });

    it('lowering the setting changes only visits started afterwards (§21 Clinic Workspace 14)', async () => {
      const patientId = await newPatient('AllowanceFrozen');
      await pastVisit({ patientId, daysAgo: 8 });
      await pastVisit({ patientId, daysAgo: 4, category: 'follow_up' });
      const started = await visitToday(patientId);
      expect(started.visit_category).toBe('follow_up');
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { free_follow_ups: 1 } });
      try {
        const read = await request(app).get(`/api/v1/encounters/${started.id}`).set(bearer(ctx.doctor.token));
        expect(read.body.data.visit_category).toBe('follow_up');
      } finally {
        await noLimit();
      }
    });
  });
});
