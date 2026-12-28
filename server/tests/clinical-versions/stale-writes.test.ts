import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * Audit CLN-04 / C4-27 / C4-25 (MVP v1.61 §9, §21): clinical writes at the version the writer saw. A write naming `expected_updated_at` on a
 * record another user has changed since answers 409 `errors.stale_write` and changes nothing; two writers holding one version cannot both
 * win; a write naming no version is accepted as before. Visit status moves and plan transitions are decided once, under the lock.
 */
describe('clinical writes at the version the writer saw (CLN-04)', () => {
  let ctx: CycleContext;
  let seq = 0;
  let serviceId: string;

  const call = (method: 'get' | 'post' | 'put', token: string, url: string, body?: Record<string, unknown>) => {
    const r = request(app)[method](`/api/v1/${url}`).set(bearer(token));
    return body ? r.send(body) : r;
  };
  const owner = (method: 'get' | 'post' | 'put', url: string, body?: Record<string, unknown>) => call(method, ctx.ownerToken, url, body);
  const stale = msg('errors.stale_write');

  const newPatient = async () => {
    seq += 1;
    return (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-VER-${seq}`, first_name: 'Version', last_name: `Patient${seq}`, phone: `+9665000611${String(seq).padStart(2, '0')}` } })).id;
  };
  const openVisit = async (patientId?: string) => {
    const id = patientId ?? (await newPatient());
    return startVisit(app, ctx.ownerToken, { patient_id: id, chief_complaint: 'Pain' });
  };
  /** A visit with one procedure, so it may be completed. */
  const visitWithProcedure = async () => {
    const visit = await openVisit();
    const proc = await owner('post', `encounters/${visit.id}/procedures`, { name: 'Scaling', unit_price: '100.00' });
    expect(proc.status).toBe(201);
    return { visit, procedure: proc.body.data as { id: string; updated_at: string } };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 0, follow_up_fee: 0 } });
    serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Crown', duration: 60, default_price: 350, dental_kind: 'crown' } })).id;
  });
  afterAll(disconnectDb);

  describe('the patient file (C4-27 - allergy lists)', () => {
    it('two staff adding different allergies from the same read: the second is refused and the first allergy survives', async () => {
      const id = await newPatient();
      const read = (await owner('get', `patients/${id}`)).body.data as { updated_at: string };
      const first = await owner('put', `patients/${id}`, { allergies: ['Penicillin'], expected_updated_at: read.updated_at });
      expect(first.status).toBe(200);
      expect(first.body.data.updated_at).not.toBe(read.updated_at);
      const second = await owner('put', `patients/${id}`, { allergies: ['Latex'], expected_updated_at: read.updated_at });
      expect(second.status).toBe(409);
      expect(second.body.message).toBe(stale);
      expect((await prisma.patient.findUniqueOrThrow({ where: { id } })).allergies).toEqual(['Penicillin']);
    });

    it('the writer who reloads and sends the new version wins; a write naming no version is refused (428)', async () => {
      const id = await newPatient();
      const v1 = (await owner('get', `patients/${id}`)).body.data.updated_at as string;
      const a = await owner('put', `patients/${id}`, { allergies: ['Penicillin'], expected_updated_at: v1 });
      const b = await owner('put', `patients/${id}`, { allergies: ['Penicillin', 'Latex'], expected_updated_at: a.body.data.updated_at });
      expect(b.status).toBe(200);
      // 079: required everywhere. A save that names no version cannot be told apart from one made on a screen left open since yesterday.
      expect((await owner('put', `patients/${id}`, { notes: 'No version sent' })).status).toBe(428);
    });

    it('two saves holding the same version at once: exactly one wins', async () => {
      const id = await newPatient();
      const v = (await owner('get', `patients/${id}`)).body.data.updated_at as string;
      const answers = await Promise.all([
        owner('put', `patients/${id}`, { allergies: ['Penicillin'], expected_updated_at: v }),
        owner('put', `patients/${id}`, { allergies: ['Latex'], expected_updated_at: v }),
      ]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await prisma.patient.findUniqueOrThrow({ where: { id } })).allergies).toHaveLength(1);
    });

    it('an unreadable version is a validation error (422), not a silent skip', async () => {
      const id = await newPatient();
      const res = await owner('put', `patients/${id}`, { notes: 'x', expected_updated_at: 'yesterday' });
      expect([400, 422]).toContain(res.status);
    });
  });

  describe('the visit', () => {
    it('visit notes written from an older read are refused (409) and keep the other tab\'s notes', async () => {
      const visit = await openVisit();
      const v = (await owner('get', `encounters/${visit.id}`)).body.data.updated_at as string;
      const mine = await owner('put', `encounters/${visit.id}`, { clinical_notes: 'Tab one', expected_updated_at: v });
      expect(mine.status).toBe(200);
      const theirs = await owner('put', `encounters/${visit.id}`, { clinical_notes: 'Tab two', expected_updated_at: v });
      expect(theirs.status).toBe(409);
      expect(theirs.body.message).toBe(stale);
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).clinical_notes).toBe('Tab one');
      // The follow-up fields carry the same check.
      const follow = await owner('put', `encounters/${visit.id}/follow-up`, { follow_up_needed: true, expected_updated_at: v });
      expect(follow.status).toBe(409);
    });

    it('completing a visit twice at once: one completes it, the other answers 409 and nothing is done twice', async () => {
      const { visit } = await visitWithProcedure();
      const answers = await Promise.all([owner('post', `encounters/${visit.id}/complete`), owner('post', `encounters/${visit.id}/complete`)]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).status).toBe('completed');
    });

    it('the completion billing hook runs exactly once under that race: one draft invoice with one line for the procedure (A1 lock order kept)', async () => {
      const { visit, procedure } = await visitWithProcedure();
      await Promise.all([owner('post', `encounters/${visit.id}/complete`), owner('post', `encounters/${visit.id}/complete`), owner('post', `encounters/${visit.id}/complete`)]);
      const invoices = await prisma.invoice.findMany({ where: { encounter_id: visit.id }, include: { items: true } });
      expect(invoices).toHaveLength(1);
      expect(invoices[0].items.filter((i) => i.procedure_id === procedure.id)).toHaveLength(1);
      // The visit is still billable afterwards: sending/refreshing finds that one draft, never a second invoice.
      const again = await owner('post', `encounters/${visit.id}/invoice`);
      expect(again.status).toBe(200);
      expect(await prisma.invoice.count({ where: { encounter_id: visit.id } })).toBe(1);
    });

    it('completing and cancelling at once: exactly one wins and the visit ends in that status', async () => {
      const { visit } = await visitWithProcedure();
      const [complete, cancel] = await Promise.all([owner('post', `encounters/${visit.id}/complete`), owner('post', `encounters/${visit.id}/cancel`, { reason: 'Patient left' })]);
      expect([complete.status, cancel.status].filter((s) => s === 200)).toHaveLength(1);
      const status = (await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).status;
      expect(status).toBe(complete.status === 200 ? 'completed' : 'cancelled');
    });

    it('reopening twice at once: one reopens it, the other is refused', async () => {
      const { visit } = await visitWithProcedure();
      await owner('post', `encounters/${visit.id}/complete`);
      const answers = await Promise.all([owner('post', `encounters/${visit.id}/reopen`, { reason: 'Reopened for the test' }), owner('post', `encounters/${visit.id}/reopen`, { reason: 'Reopened for the test' })]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
    });
  });

  describe('findings and procedures', () => {
    it('a finding edited from an older read is refused (409); from the new version it is saved', async () => {
      const visit = await openVisit();
      const made = await owner('post', `encounters/${visit.id}/diagnoses`, { name: 'Caries', kind: 'diagnosis' });
      expect(made.status).toBe(201);
      const v = made.body.data.updated_at as string;
      const first = await owner('put', `diagnoses/${made.body.data.id}`, { notes: 'First', expected_updated_at: v });
      expect(first.status).toBe(200);
      const second = await owner('put', `diagnoses/${made.body.data.id}`, { notes: 'Second', expected_updated_at: v });
      expect(second.status).toBe(409);
      expect((await prisma.diagnosis.findUniqueOrThrow({ where: { id: made.body.data.id } })).notes).toBe('First');
      expect((await owner('put', `diagnoses/${made.body.data.id}`, { notes: 'Third', expected_updated_at: first.body.data.updated_at })).status).toBe(200);
    });

    it('a procedure edited from an older read is refused (409), and two at once let one win', async () => {
      const { procedure } = await visitWithProcedure();
      const first = await owner('put', `procedures/${procedure.id}`, { notes: 'First', expected_updated_at: procedure.updated_at });
      expect(first.status).toBe(200);
      expect((await owner('put', `procedures/${procedure.id}`, { notes: 'Second', expected_updated_at: procedure.updated_at })).status).toBe(409);
      const v = first.body.data.updated_at as string;
      const race = await Promise.all([
        owner('put', `procedures/${procedure.id}`, { notes: 'A', expected_updated_at: v }),
        owner('put', `procedures/${procedure.id}`, { notes: 'B', expected_updated_at: v }),
      ]);
      expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    });
  });

  describe('tooth records, plans and intake', () => {
    it('a tooth saved from an older read is refused (409)', async () => {
      const visit = await openVisit();
      const patientId = (await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).patient_id;
      const chart = (await owner('get', `patients/${patientId}/dental-chart`)).body.data as { id: string };
      const teeth = (await owner('get', `dental-charts/${chart.id}/teeth`)).body.data as { id: string; updated_at: string }[];
      const tooth = teeth[0];
      const first = await owner('put', `teeth/${tooth.id}`, { notes: 'Sensitive', expected_updated_at: tooth.updated_at });
      expect(first.status).toBe(200);
      const second = await owner('put', `teeth/${tooth.id}`, { notes: 'Fractured', expected_updated_at: tooth.updated_at });
      expect(second.status).toBe(409);
      expect((await prisma.toothRecord.findUniqueOrThrow({ where: { id: tooth.id } })).notes).toBe('Sensitive');
    });

    /** A presented one-item plan. */
    const presentedPlan = async () => {
      const patientId = await newPatient();
      const made = await call('post', ctx.doctor.token, 'treatment-plans', { patient_id: patientId, title: 'Crowns' });
      const id = made.body.data.id as string;
      const phase = await call('post', ctx.doctor.token, `treatment-plans/${id}/phases`, { name: 'Fit' });
      await call('post', ctx.doctor.token, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId });
      return id;
    };

    it('a plan edited from an older read is refused (409); the new version saves', async () => {
      const id = await presentedPlan();
      const v = (await call('get', ctx.doctor.token, `treatment-plans/${id}`)).body.data.updated_at as string;
      const first = await call('put', ctx.doctor.token, `treatment-plans/${id}`, { title: 'First title', expected_updated_at: v });
      expect(first.status).toBe(200);
      expect((await call('put', ctx.doctor.token, `treatment-plans/${id}`, { title: 'Second title', expected_updated_at: v })).status).toBe(409);
      expect((await prisma.treatmentPlan.findUniqueOrThrow({ where: { id } })).title).toBe('First title');
    });

    it('C4-25: accepting and cancelling a presented plan at once: exactly one wins and the plan is consistent with it', async () => {
      const id = await presentedPlan();
      expect((await call('post', ctx.doctor.token, `treatment-plans/${id}/present`)).status).toBe(200);
      const [accept, cancel] = await Promise.all([
        call('post', ctx.doctor.token, `treatment-plans/${id}/accept`, { acknowledgment_method: 'verbal' }),
        call('post', ctx.doctor.token, `treatment-plans/${id}/cancel`, { reason: 'Patient changed their mind' }),
      ]);
      expect([accept.status, cancel.status].filter((s) => s === 200)).toHaveLength(1);
      const plan = await prisma.treatmentPlan.findUniqueOrThrow({ where: { id } });
      const agreements = await prisma.planAgreement.count({ where: { treatment_plan_id: id } });
      if (accept.status === 200) {
        expect(plan.status).toBe('accepted');
        expect(agreements).toBe(1);
      } else {
        expect(plan.status).toBe('cancelled');
        expect(agreements).toBe(0);
      }
    });

    it('C4-25: presenting twice at once presents once', async () => {
      const id = await presentedPlan();
      const answers = await Promise.all([call('post', ctx.doctor.token, `treatment-plans/${id}/present`), call('post', ctx.doctor.token, `treatment-plans/${id}/present`)]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it('the visit intake saved from an older read is refused (409)', async () => {
      const visit = await openVisit();
      const first = await owner('put', `encounters/${visit.id}/intake`, { pulse: 70 });
      expect(first.status).toBeLessThan(300);
      const v = first.body.data.updated_at as string;
      const second = await owner('put', `encounters/${visit.id}/intake`, { pulse: 80, expected_updated_at: v });
      expect(second.status).toBe(200);
      const third = await owner('put', `encounters/${visit.id}/intake`, { pulse: 90, expected_updated_at: v });
      expect(third.status).toBe(409);
      expect((await prisma.visitIntake.findFirstOrThrow({ where: { encounter_id: visit.id } })).pulse).toBe(80);
    });
  });

  /**
   * T127 / CARE-01 (#146): the case the issue names - a clinic with two people editing the same record at once. Every case here uses two
   * different authorized users, not one token twice, and every refusal names `stale_write` so a client can tell it from any other 409.
   */
  describe('two clinicians on the same visit (T127, CARE-01)', () => {
    const asDoctor = (method: 'get' | 'post' | 'put', url: string, body?: Record<string, unknown>) => call(method, ctx.doctor.token, url, body);
    /**
     * A visit the fixture doctor provides, opened with the doctor's own token. A doctor's encounter scope is `own`, so a visit the
     * owner opened (the owner is then its provider) answers 404 to the doctor before any conflict could be decided.
     */
    const openDoctorVisit = async () => startVisit(app, ctx.doctor.token, { patient_id: await newPatient(), chief_complaint: 'Pain' });
    const asOtherDoctor = (method: 'get' | 'post' | 'put', url: string, body?: Record<string, unknown>) => call(method, ctx.otherDoctor.token, url, body);
    const patientOf = async (encounterId: string) => (await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } })).patient_id;
    /**
     * #665: sends the requests while the visit's row is locked, and lets go only once PostgreSQL has all of them waiting. A request waits after it has read the
     * visit, so each of them decided from the open one. `Promise.all` alone does not promise that: one that arrives after the first has committed reads a
     * finished visit, and that answer is 200 on purpose (#405).
     */
    const whileVisitIsHeld = async <T>(encounterId: string, send: () => PromiseLike<T>[]): Promise<T[]> => {
      let sent: Promise<T[]> | undefined;
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM encounters WHERE id = ${encounterId}::uuid FOR UPDATE`;
        const requests = send();
        sent = Promise.all(requests);
        sent.catch(() => undefined); // awaited below, after the lock is gone
        for (let tries = 0; ; tries += 1) {
          const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
            SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          if (waiting >= requests.length) break;
          if (tries > 400) throw new Error(`only ${waiting} of ${requests.length} requests reached the visit`);
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      }, { timeout: 20_000 });
      return sent!;
    };
    /** Two open plans of the patient, for the plan-link race. */
    const twoPlans = async (patientId: string) => {
      const ids: string[] = [];
      for (const title of ['First plan', 'Second plan']) {
        const made = await call('post', ctx.doctor.token, 'treatment-plans', { patient_id: patientId, title });
        expect(made.status).toBe(201);
        // Only an Accepted or In-progress plan may hold a session of a visit (FR-002); the present/accept flow itself is proven by the
        // C4-25 cases, so this fixture sets the status the link requires.
        await prisma.treatmentPlan.update({ where: { id: made.body.data.id as string }, data: { status: 'accepted' } });
        ids.push(made.body.data.id as string);
      }
      return ids;
    };

    it('the clinic owner and the visit\'s own doctor writing the notes from one read: one commit, the other refused, the doctor\'s reload wins', async () => {
      const visit = await openDoctorVisit();
      const v = (await owner('get', `encounters/${visit.id}`)).body.data.updated_at as string;
      const mine = await owner('put', `encounters/${visit.id}`, { clinical_notes: 'Owner note', expected_updated_at: v });
      expect(mine.status).toBe(200);
      const theirs = await asDoctor('put', `encounters/${visit.id}`, { clinical_notes: 'Doctor note', expected_updated_at: v });
      expect(theirs.status).toBe(409);
      expect(theirs.body.error?.code).toBe('stale_write');
      expect(theirs.body.message).toBe(stale);
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).clinical_notes).toBe('Owner note');
      // The doctor reloads (the page's *Reload the visit*) and saves on the version now on screen.
      const fresh = (await asDoctor('get', `encounters/${visit.id}`)).body.data.updated_at as string;
      expect(fresh).not.toBe(v);
      const again = await asDoctor('put', `encounters/${visit.id}`, { clinical_notes: 'Owner note and doctor note', expected_updated_at: fresh });
      expect(again.status).toBe(200);
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).clinical_notes).toBe('Owner note and doctor note');
    });

    it('*Treatment finished* decided from a read that moved on is refused (409 stale_write) and the first decision stands', async () => {
      const visit = await openDoctorVisit();
      const v = (await owner('get', `encounters/${visit.id}`)).body.data.updated_at as string;
      expect((await owner('put', `encounters/${visit.id}`, { clinical_notes: 'Seen', expected_updated_at: v })).status).toBe(200);
      const late = await asDoctor('put', `encounters/${visit.id}/case`, { closed: true, expected_updated_at: v });
      expect(late.status).toBe(409);
      expect(late.body.error?.code).toBe('stale_write');
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).case_closed).toBe(false);
    });

    it('two people deciding *Treatment finished* at once from the same read: one wins and the visit carries that decision', async () => {
      const visit = await openDoctorVisit();
      const v = (await owner('get', `encounters/${visit.id}`)).body.data.updated_at as string;
      const answers = await whileVisitIsHeld(visit.id, () => [
        owner('put', `encounters/${visit.id}/case`, { closed: true, expected_updated_at: v }),
        asDoctor('put', `encounters/${visit.id}/case`, { closed: true, expected_updated_at: v }),
      ]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
      const row = await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } });
      expect(row.case_closed).toBe(true);
      // The decision is recorded against the person whose write committed, never against the refused one.
      if (answers[1].status === 200) expect(row.case_closed_by).toBe(ctx.doctor.id);
      else expect(row.case_closed_by).not.toBe(ctx.doctor.id);
    });

    // #405: the one versioned write that answers before it looks at the version. Asking for the state the visit is already in writes nothing, so there is
    // nothing to conflict with, and a refusal would tell a person that somebody else changed what they changed themselves.
    it('*Treatment finished* asked again from an old read answers 200, writes nothing, and keeps the first decision', async () => {
      const visit = await openDoctorVisit();
      const v = (await owner('get', `encounters/${visit.id}`)).body.data.updated_at as string;
      expect((await asDoctor('put', `encounters/${visit.id}/case`, { closed: true, expected_updated_at: v })).status).toBe(200);
      const first = await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } });
      expect(first.updated_at.toISOString()).not.toBe(v);
      for (const again of [asDoctor, owner]) {
        const answer = await again('put', `encounters/${visit.id}/case`, { closed: true, expected_updated_at: v });
        expect(answer.status).toBe(200);
        expect(answer.body.data.case_closed).toBe(true);
      }
      expect(await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).toEqual(first);
      // The other direction is a change, so the old read is refused.
      const reopened = await asDoctor('put', `encounters/${visit.id}/case`, { closed: false, expected_updated_at: v });
      expect(reopened.status).toBe(409);
      expect(reopened.body.error?.code).toBe('stale_write');
      expect(await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).toEqual(first);
    });

    it('two people linking different plans of the patient from one read: one wins and the visit is a session of it', async () => {
      const visit = await openDoctorVisit();
      const [first, second] = await twoPlans(await patientOf(visit.id));
      const v = (await owner('get', `encounters/${visit.id}`)).body.data.updated_at as string;
      const answers = await Promise.all([
        owner('put', `encounters/${visit.id}/treatment-plan`, { treatment_plan_id: first, expected_updated_at: v }),
        asDoctor('put', `encounters/${visit.id}/treatment-plan`, { treatment_plan_id: second, expected_updated_at: v }),
      ]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
      const winner = answers[0].status === 200 ? first : second;
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).treatment_plan_id).toBe(winner);
    });

    it('a write that names no version is refused (428) - the case, the plan and the visit alike', async () => {
      const visit = await openDoctorVisit();
      const v = (await owner('get', `encounters/${visit.id}`)).body.data.updated_at as string;
      expect((await owner('put', `encounters/${visit.id}`, { clinical_notes: 'Seen', expected_updated_at: v })).status).toBe(200);
      // 079 (`shared/version.ts`): a clinical write names the version it read, or it is refused - and nothing is written.
      expect((await asDoctor('put', `encounters/${visit.id}/case`, { closed: true })).status).toBe(428);
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).case_closed).toBe(false);
      const [plan] = await twoPlans(await patientOf(visit.id));
      expect((await asDoctor('put', `encounters/${visit.id}/treatment-plan`, { treatment_plan_id: plan })).status).toBe(428);
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).treatment_plan_id).toBeNull();
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).treatment_plan_id).toBeNull();
    });

    it('a provider who is not on the visit is refused, and nothing is written', async () => {
      const visit = await openDoctorVisit();
      const v = (await owner('get', `encounters/${visit.id}`)).body.data.updated_at as string;
      const refused = await asOtherDoctor('put', `encounters/${visit.id}`, { clinical_notes: 'Not my patient', expected_updated_at: v });
      expect([403, 404]).toContain(refused.status);
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).clinical_notes).toBeNull();
    });
  });
});
