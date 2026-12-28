jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, loginAs } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';
import { uploadAs, pdf } from '../documents/fixtures';
import { giveDermatology, LESION, today as dermToday, uploadPhoto } from '../derm/fixtures';
import * as followUpService from '../../src/modules/follow-up/follow-up.service';
import { runAsOrganization } from '../../src/shared/request-context';
import { appointmentsTodayKey, dashboardPrefix, patientProfileKey, reportKey, slotsKey } from '../../src/shared/cache';
import { isoDate, nowInZone, parseDate } from '../../src/shared/time';

/**
 * 079 (stale writes): a chart write now has to say which version it was made at, so these permission and context cases read the row first - the
 * refusal they are about (403, 409) still comes after the version check, and a case that sends no version would be refused for the wrong reason.
 */
const chartVersionOf = async (id: string) =>
  (await prisma.dentalChart.findUniqueOrThrow({ where: { id } })).last_updated_at.toISOString();

/** The same, for an encounter: the version its own update route asks for. */
const encounterVersionOf = async (id: string) =>
  (await prisma.encounter.findUniqueOrThrow({ where: { id } })).updated_at.toISOString();

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
};

const waitForEpisodeLockWaiters = async (expected: number) => {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) AS count FROM pg_locks
      WHERE NOT granted
    `;
    if (Number(rows[0]?.count ?? 0n) >= expected) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Expected ${expected} care-episode lock waiter(s) before timeout`);
};

describe('care episode emergency takeover integration policy', () => {
  let ctx: CycleContext;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { license_number: 'LIC-TAKEOVER-DOCTOR' } });
    await prisma.user.update({ where: { id: ctx.otherDoctor.id }, data: { license_number: 'LIC-TAKEOVER-CURRENT' } });
    await giveDermatology(ctx.organizationId);
    const permission = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'takeover' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: permission.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: permission.id, scope: 'all' },
    });
    const planWrite = await prisma.permission.findFirstOrThrow({ where: { resource: 'treatment_plans', action: 'write' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: planWrite.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: planWrite.id, scope: 'all' },
    });
  }, 60_000);
  afterAll(disconnectDb);

  it('lists eligible same-branch targets and lets a targeted doctor accept an offer from the dashboard inbox', async () => {
    const policy = await request(app).get('/api/v1/care-episodes/policy').set(bearer(ctx.doctor.token));
    expect(policy.status).toBe(200);
    expect(policy.body.data).toEqual({ strict: true });

    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Assignment workflow test' });
    const reportText = 'The patient attended for assessment and received the documented treatment.';
    const originalReport = await request(app).post(`/api/v1/encounters/${visit.id}/visit-documents`).set(bearer(ctx.doctor.token))
      .send({ kind: 'medical_report', body_en: reportText });
    expect(originalReport.status).toBe(201);
    const context = await request(app).get(`/api/v1/care-episodes/encounters/${visit.id}/assignment-context`)
      .set(bearer(ctx.doctor.token));
    expect(context.status).toBe(200);
    expect(context.body.data).toMatchObject({ episode_id: expect.any(String), revision: 1, capabilities: { offer_provider: true } });
    expect(JSON.stringify(context.body.data)).not.toContain('Assignment workflow test');
    const appointmentContext = await request(app).get(`/api/v1/care-episodes/appointments/${visit.appointment_id}/assignment-context`)
      .set(bearer(ctx.doctor.token));
    expect(appointmentContext.status).toBe(200);
    expect(appointmentContext.body.data).toMatchObject({ parent_type: 'appointment', parent_id: visit.appointment_id });

    const targets = await request(app).get('/api/v1/care-episodes/assignment-targets')
      .query({ parent_type: 'encounter', parent_id: visit.id, kind: 'provider' }).set(bearer(ctx.doctor.token));
    if (targets.status !== 200) throw new Error(JSON.stringify(targets.body));
    expect(targets.status).toBe(200);
    expect(targets.body.data.map((user: { id: string }) => user.id)).toContain(ctx.otherDoctor.id);
    expect(targets.body.data.map((user: { id: string }) => user.id)).not.toContain(ctx.doctor.id);

    const input = {
      expected_revision: 1, target_user_id: ctx.otherDoctor.id, idempotency_key: 'provider-offer-workflow-0001',
      reason_category: 'coverage', reason: 'Covering the next part of the scheduled visit',
    };
    const created = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/provider-transfers`)
      .set(bearer(ctx.doctor.token)).send(input);
    expect(created.status).toBe(200);
    const inbox = await request(app).get('/api/v1/care-episodes/transfers/mine').set(bearer(ctx.otherDoctor.token));
    expect(inbox.status).toBe(200);
    expect(inbox.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: created.body.data.id, is_target: true })]));
    expect(JSON.stringify(inbox.body.data)).not.toContain('Assignment workflow test');

    const accepted = await request(app).post(`/api/v1/care-episodes/transfers/${created.body.data.id}/accept`)
      .set(bearer(ctx.otherDoctor.token)).send({});
    if (accepted.status !== 200) throw new Error(JSON.stringify(accepted.body));
    expect(accepted.status).toBe(200);
    expect(accepted.body.data).toMatchObject({ status: 'accepted', revision: 2 });
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).provider_id).toBe(ctx.otherDoctor.id);
    const afterAssignment = await request(app).get(`/api/v1/care-episodes/encounters/${visit.id}/assignment-context`)
      .set(bearer(ctx.otherDoctor.token));
    expect(afterAssignment.status).toBe(200);
    expect(afterAssignment.body.data.assignment_history).toEqual(expect.arrayContaining([expect.objectContaining({
      mode: 'provider_transfer', responsibility_revision: 2, reason: input.reason,
    })]));
    const acceptedHistory = await prisma.careEpisodeAssignmentHistory.findFirstOrThrow({
      where: { episode_id: context.body.data.episode_id, responsibility_revision: 2 },
    });
    await expect(prisma.careEpisodeAssignmentHistory.update({
      where: { id: acceptedHistory.id }, data: { reason: 'tampered after acceptance' },
    })).rejects.toThrow(/append only/i);
    await expect(prisma.careEpisodeAssignmentHistory.delete({ where: { id: acceptedHistory.id } }))
      .rejects.toThrow(/append only/i);
    const transferNotices = await prisma.notification.findMany({
      where: { event_key: `care-episode:${context.body.data.episode_id}:responsibility:2` }, select: { user_id: true },
    });
    expect(transferNotices.map(({ user_id }) => user_id)).toEqual(expect.arrayContaining([ctx.doctor.id, ctx.otherDoctor.id, ctx.userId]));

    const formerProviderCancel = await request(app).post(`/api/v1/visit-documents/${originalReport.body.data.id}/cancel`)
      .set(bearer(ctx.doctor.token)).send({ reason: 'Former provider cannot cancel after transfer' });
    expect(formerProviderCancel.status).toBe(404);
    const formerProviderCorrection = await request(app).post(`/api/v1/visit-documents/${originalReport.body.data.id}/correct`)
      .set(bearer(ctx.doctor.token)).send({ reason: 'Former provider cannot correct after transfer' });
    expect(formerProviderCorrection.status).toBe(404);
    const formerProviderIssue = await request(app).post(`/api/v1/encounters/${visit.id}/visit-documents`).set(bearer(ctx.doctor.token))
      .send({ kind: 'medical_report', body_en: reportText });
    expect(formerProviderIssue.status).toBe(404);
    expect(await prisma.visitDocument.count({ where: { encounter_id: visit.id } })).toBe(1);
    expect(await prisma.visitDocument.findUniqueOrThrow({ where: { id: originalReport.body.data.id }, include: { superseded_by: { select: { id: true } } } }))
      .toMatchObject({ status: 'issued', superseded_by: null });

    const correction = await request(app).post(`/api/v1/visit-documents/${originalReport.body.data.id}/correct`)
      .set(bearer(ctx.otherDoctor.token)).send({ reason: 'Correcting the report after handover' });
    expect(correction.status).toBe(200);
    expect(correction.body.data.prefill).toMatchObject({ supersedes_id: originalReport.body.data.id, body_en: expect.any(String) });
    expect(correction.body.data.cancelled.status).toBe('cancelled');
    const correctedReport = await request(app).post(`/api/v1/encounters/${visit.id}/visit-documents`).set(bearer(ctx.otherDoctor.token))
      .send({ kind: 'medical_report', body_en: `${reportText} Correction reviewed by the current provider.`, supersedes_id: originalReport.body.data.id });
    expect(correctedReport.status).toBe(201);
    expect(correctedReport.body.data).toMatchObject({ supersedes_id: originalReport.body.data.id, issuer: { id: ctx.otherDoctor.id } });
  });

  it('uses the transferred provider for completed-visit follow-up lists and reminder candidates', async () => {
    const patient = await prisma.patient.create({ data: {
      branch_id: ctx.branchId, patient_number: `P-TAKEOVER-FOLLOWUP-${Date.now()}`,
      first_name: 'Transfer', last_name: 'Follow-up', phone: '+966500006001',
    } });
    const priorVisit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Prior visit remains with original provider' });
    expect(priorVisit.appointment_id).toBeTruthy();
    expect((await request(app).post(`/api/v1/encounters/${priorVisit.id}/complete`).set(bearer(ctx.doctor.token)).send({})).status).toBe(200);
    const entitlement = await prisma.followUpEntitlement.findUniqueOrThrow({ where: { anchor_appointment_id: priorVisit.appointment_id! } });
    expect(entitlement).toMatchObject({ patient_id: patient.id, provider_id: ctx.doctor.id });
    const redemptionAppointment = await createAppointment(ctx, { patientId: patient.id, providerId: ctx.doctor.id, status: 'completed' });
    const redemption = await prisma.followUpRedemption.create({ data: {
      organization_id: ctx.organizationId, entitlement_id: entitlement.id, appointment_id: redemptionAppointment.id, sequence: 1,
    } });

    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Transferred follow-up provider' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { timezone: true } });
    const cacheDay = nowInZone(organization.timezone).date;
    const appointmentCache = appointmentsTodayKey(ctx.organizationId, episode.branch_id, cacheDay);
    const slotsCache = slotsKey(ctx.organizationId, episode.branch_id, ctx.doctor.id, cacheDay, 30);
    const dashboardCache = `${dashboardPrefix(ctx.organizationId, episode.branch_id)}${cacheDay}:all`;
    const patientCache = patientProfileKey(ctx.organizationId, patient.id);
    const reportCache = reportKey(ctx.organizationId, 'appointments', 'all', 'responsibility-cache-check');
    const otherTenantReportCache = reportKey('00000000-0000-4000-8000-0000000000ff', 'appointments', 'all', 'responsibility-cache-check');
    await Promise.all([appointmentCache, slotsCache, dashboardCache, patientCache, reportCache, otherTenantReportCache]
      .map((key) => redis.set(key, 'cached', 'EX', 600)));
    const offer = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/provider-transfers`)
      .set(bearer(ctx.doctor.token)).send({
        expected_revision: episode.revision,
        target_user_id: ctx.otherDoctor.id,
        idempotency_key: 'follow-up-current-provider-0001',
        reason_category: 'coverage',
        reason: 'The incoming provider will finish the visit and own follow-up',
      });
    expect(offer.status).toBe(200);
    const accepted = await request(app).post(`/api/v1/care-episodes/transfers/${offer.body.data.id}/accept`)
      .set(bearer(ctx.otherDoctor.token)).send({});
    expect(accepted.status).toBe(200);
    await expect(Promise.all([appointmentCache, slotsCache, dashboardCache, patientCache, reportCache].map((key) => redis.exists(key))))
      .resolves.toEqual([0, 0, 0, 0, 0]);
    expect(await redis.exists(otherTenantReportCache)).toBe(1);
    const assignedEpisode = await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } });
    expect(assignedEpisode).toMatchObject({ responsible_provider_id: ctx.otherDoctor.id, booked_provider_id: episode.booked_provider_id,
      financial_provider_id: episode.financial_provider_id });
    expect(await prisma.encounter.findUniqueOrThrow({ where: { id: priorVisit.id } })).toMatchObject({
      provider_id: ctx.doctor.id, patient_id: patient.id, status: 'completed',
    });
    expect(await prisma.followUpEntitlement.findUniqueOrThrow({ where: { id: entitlement.id } })).toMatchObject({
      patient_id: patient.id, provider_id: ctx.doctor.id, anchor_appointment_id: priorVisit.appointment_id,
    });
    expect(await prisma.followUpRedemption.findUniqueOrThrow({ where: { id: redemption.id } })).toMatchObject({
      entitlement_id: entitlement.id, appointment_id: redemptionAppointment.id, sequence: 1,
    });

    const futureFollowUpDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const visitVersion = (await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).updated_at.toISOString();
    const followUp = await request(app).put(`/api/v1/encounters/${visit.id}/follow-up`)
      .set(bearer(ctx.otherDoctor.token)).send({ follow_up_needed: true, follow_up_date: futureFollowUpDate, follow_up_notes: 'Review after transfer', expected_updated_at: visitVersion });
    if (followUp.status !== 200) throw new Error(JSON.stringify(followUp.body));
    expect(followUp.status).toBe(200);
    const completed = await request(app).post(`/api/v1/encounters/${visit.id}/complete`)
      .set(bearer(ctx.otherDoctor.token)).send({});
    expect(completed.status).toBe(200);

    // The API accepts future follow-up dates; set the fixture to the organization's due day to exercise the daily reminder query.
    const followUpDate = nowInZone(organization.timezone).date;
    await prisma.encounter.update({ where: { id: visit.id }, data: { follow_up_date: parseDate(followUpDate) } });

    const list = await request(app).get('/api/v1/follow-ups').set(bearer(ctx.otherDoctor.token));
    expect(list.status).toBe(200);
    const currentFollowUp = list.body.data.items.find((item: { id: string }) => item.id === visit.id);
    expect(currentFollowUp).toMatchObject({ follow_up_date: followUpDate, provider: { id: ctx.otherDoctor.id } });
    expect(currentFollowUp.booking).toBeNull();
    const formerProviderList = await request(app).get('/api/v1/follow-ups').set(bearer(ctx.doctor.token));
    expect(formerProviderList.status).toBe(200);
    expect(formerProviderList.body.data.items).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: visit.id })]));

    const persistedFollowUp = await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id }, select: { follow_up_date: true } });
    const reminderDay = isoDate(persistedFollowUp.follow_up_date!);
    const reminderCandidates = await runAsOrganization(ctx.organizationId, () => followUpService.dueFollowUps(ctx.organizationId, reminderDay));
    expect(reminderCandidates).toEqual(expect.arrayContaining([expect.objectContaining({
      id: visit.id, provider: expect.objectContaining({ id: ctx.otherDoctor.id }),
    })]));
  }, 60_000);

  it('lets an authorized manager resolve a missing desk assignment only with evidence and incoming receptionist acceptance', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Desk assignment workflow' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: null, status: 'assignment_required' } });
    const acceptPermission = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'accept_transfer' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.receptionist, permission_id: acceptPermission.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.receptionist, permission_id: acceptPermission.id, scope: 'all' },
    });

    const input = {
      expected_revision: episode.revision, target_user_id: ctx.receptionist.id,
      idempotency_key: 'resolve-desk-assignment-0001', reason_category: 'missing_assignment',
      reason: 'Assigning an available receptionist to continue desk work', evidence_reference: 'staffing-log-2026-12-07',
    };
    const created = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/resolve-assignment`)
      .set(bearer(ctx.ownerToken)).send(input);
    expect(created.status).toBe(200);
    expect(created.body.data).toMatchObject({ status: 'pending' });
    expect(await prisma.careEpisodeTransferOffer.findUniqueOrThrow({ where: { id: created.body.data.id } })).toMatchObject({
      kind: 'receptionist', target_user_id: ctx.receptionist.id, evidence_reference: input.evidence_reference,
    });

    const accepted = await request(app).post(`/api/v1/care-episodes/transfers/${created.body.data.id}/accept`)
      .set(bearer(ctx.receptionist.token)).send({});
    expect(accepted.status).toBe(200);
    expect(accepted.body.data).toMatchObject({ status: 'accepted', revision: episode.revision + 1 });
    expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).toMatchObject({
      responsible_provider_id: ctx.doctor.id, responsible_receptionist_id: ctx.receptionist.id,
      status: 'active', revision: episode.revision + 1,
    });
    expect(await prisma.careEpisodeAssignmentHistory.findFirst({ where: { episode_id: episode.id, mode: 'missing_assignment_resolution' } })).toMatchObject({
      reason: input.reason, evidence_reference: input.evidence_reference, responsibility_revision: episode.revision + 1,
    });
  });

  it('locks a visit before manual plan completion links its procedure and denies the former provider after takeover', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Treatment plan link responsibility' });
    const createdPlan = await request(app).post('/api/v1/treatment-plans').set(bearer(ctx.doctor.token))
      .send({ patient_id: ctx.patientId, title: 'Responsibility link plan' });
    expect(createdPlan.status).toBe(201);
    const phase = await request(app).post(`/api/v1/treatment-plans/${createdPlan.body.data.id}/phases`)
      .set(bearer(ctx.doctor.token)).send({ name: 'Visit work' });
    expect(phase.status).toBe(201);
    const planned = await request(app).post(`/api/v1/treatment-phases/${phase.body.data.id}/procedures`)
      .set(bearer(ctx.doctor.token)).send({ name: 'Visit restoration', estimated_price: 125 });
    expect(planned.status).toBe(201);
    expect((await request(app).post(`/api/v1/treatment-plans/${createdPlan.body.data.id}/present`).set(bearer(ctx.doctor.token))).status).toBe(200);
    expect((await request(app).post(`/api/v1/treatment-plans/${createdPlan.body.data.id}/accept`).set(bearer(ctx.doctor.token))
      .send({ acknowledgment_method: 'verbal' })).status).toBe(200);

    const procedure = await prisma.procedure.create({
      data: {
        organization_id: ctx.organizationId, encounter_id: visit.id, patient_id: ctx.patientId,
        provider_id: ctx.doctor.id, name: 'Completed restoration', unit_price: 125, total_price: 125,
        status: 'completed', performed_at: new Date(),
      },
    });
    const takeover = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
      .set(bearer(ctx.otherDoctor.token)).send({
        expected_revision: 1, idempotency_key: 'takeover-plan-link-responsibility-01',
        reason: 'Taking over the visit before plan reconciliation', confirm: true,
      });
    expect(takeover.status).toBe(200);

    const formerProvider = await request(app).post(`/api/v1/planned-procedures/${planned.body.data.id}/complete`)
      .set(bearer(ctx.doctor.token)).send({ procedure_id: procedure.id });
    expect(formerProvider.status).toBe(403);
    expect(await prisma.plannedProcedure.findUniqueOrThrow({ where: { id: planned.body.data.id } })).toMatchObject({ status: 'planned', procedure_id: null });
    expect(await prisma.procedure.findUniqueOrThrow({ where: { id: procedure.id } })).toMatchObject({ planned_procedure_id: null, treatment_plan_id: null });

    const currentProvider = await request(app).post(`/api/v1/planned-procedures/${planned.body.data.id}/complete`)
      .set(bearer(ctx.otherDoctor.token)).send({ procedure_id: procedure.id });
    expect(currentProvider.status).toBe(200);
    expect(await prisma.plannedProcedure.findUniqueOrThrow({ where: { id: planned.body.data.id } })).toMatchObject({ status: 'completed', procedure_id: procedure.id });
    expect(await prisma.procedure.findUniqueOrThrow({ where: { id: procedure.id } })).toMatchObject({ planned_procedure_id: planned.body.data.id, treatment_plan_id: createdPlan.body.data.id });
  });

  it('requires the current responsible provider to create an encounter-linked treatment plan', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.otherPatientId, chief_complaint: 'Encounter-linked treatment plan' });
    const input = { patient_id: ctx.otherPatientId, encounter_id: visit.id, title: 'Visit plan responsibility' };
    const unrelatedProvider = await request(app).post('/api/v1/treatment-plans').set(bearer(ctx.otherDoctor.token)).send(input);
    expect(unrelatedProvider.status).toBe(403);
    expect(await prisma.treatmentPlan.count({ where: { title: input.title, patient_id: ctx.otherPatientId } })).toBe(0);

    const responsibleProvider = await request(app).post('/api/v1/treatment-plans').set(bearer(ctx.doctor.token)).send(input);
    expect(responsibleProvider.status).toBe(201);
    expect(responsibleProvider.body.data.encounter.id).toBe(visit.id);

    const takeover = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
      .set(bearer(ctx.otherDoctor.token)).send({
        expected_revision: 1, idempotency_key: 'takeover-plan-create-responsibility-01',
        reason: 'Taking over the visit before plan creation', confirm: true,
      });
    expect(takeover.status).toBe(200);

    const formerProvider = await request(app).post('/api/v1/treatment-plans').set(bearer(ctx.doctor.token)).send(input);
    expect(formerProvider.status).toBe(403);
    expect(await prisma.treatmentPlan.count({ where: { title: input.title, patient_id: ctx.otherPatientId } })).toBe(1);

    const currentProvider = await request(app).post('/api/v1/treatment-plans').set(bearer(ctx.otherDoctor.token)).send(input);
    expect(currentProvider.status).toBe(201);
    expect(currentProvider.body.data.encounter.id).toBe(visit.id);
  });

  it('requires the assigned receptionist to offer a desk handover and the incoming receptionist to accept it', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.otherPatientId, chief_complaint: 'Desk handover acceptance' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: ctx.receptionist.id, status: 'active' } });

    const incomingEmail = 'receptionist2-cycle@test.clinic';
    const incoming = await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, email: incomingEmail,
        password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'receptionist2', last_name: 'User', is_provider: false,
        user_roles: { create: [{ role_id: ctx.roles.receptionist }] },
      },
    });
    const incomingToken = await loginAs(app, incomingEmail);
    const handoverGrant = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'handover_desk' } });
    const acceptGrant = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'accept_transfer' } });
    const appointmentUpdate = await prisma.permission.findFirstOrThrow({ where: { resource: 'appointments', action: 'update' } });
    for (const [roleId, permission] of [[ctx.roles.receptionist, handoverGrant], [ctx.roles.receptionist, appointmentUpdate], [ctx.roles.receptionist, acceptGrant]] as const) {
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: roleId, permission_id: permission.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: roleId, permission_id: permission.id, scope: 'all' },
      });
    }

    const created = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/desk-handovers`)
      .set(bearer(ctx.receptionist.token)).send({
        expected_revision: episode.revision, target_user_id: incoming.id, idempotency_key: 'desk-handover-acceptance-001',
        reason_category: 'coverage', reason: 'Shift handover to the available desk manager',
      });
    if (created.status !== 200) {
      const state = await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id }, include: { encounter: true, appointment: true } });
      throw new Error(JSON.stringify({ response: created.body, episode: state.status, encounter: state.encounter?.status, appointment: state.appointment?.status }));
    }
    expect(created.status).toBe(200);
    expect(created.body.data).toMatchObject({ status: 'pending' });
    expect(await prisma.careEpisodeTransferOffer.findUniqueOrThrow({ where: { id: created.body.data.id } }))
      .toMatchObject({ kind: 'receptionist', status: 'pending', target_user_id: incoming.id });
    expect((await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).responsible_receptionist_id).toBe(ctx.receptionist.id);

    const accepted = await request(app).post(`/api/v1/care-episodes/transfers/${created.body.data.id}/accept`).set(bearer(incomingToken)).send({});
    expect(accepted.status).toBe(200);
    expect(accepted.body.data).toMatchObject({ status: 'accepted', revision: episode.revision + 1 });
    expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).toMatchObject({
      responsible_provider_id: ctx.doctor.id, responsible_receptionist_id: incoming.id, revision: episode.revision + 1,
    });
    expect(await prisma.careEpisodeAssignmentHistory.findFirst({ where: { episode_id: episode.id, mode: 'desk_handover' } }))
      .toMatchObject({ responsibility_revision: episode.revision + 1, receptionist_before_id: ctx.receptionist.id, receptionist_after_id: incoming.id });
  });

  it('atomically transfers the active visit, revokes the prior doctor, preserves booking identity and replays idempotently', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Sensitive initial complaint' });
    const activeEpisode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    await prisma.careEpisode.update({ where: { id: activeEpisode.id }, data: { responsible_receptionist_id: ctx.receptionist.id, status: 'active' } });
    const missingMicrobiologyContext = await request(app).post(`/api/v1/patients/${ctx.patientId}/microbiology-samples`)
      .set(bearer(ctx.doctor.token)).send({ sample_date: dermToday(), counts: {} });
    expect(missingMicrobiologyContext.status).toBe(409);
    const microbiologyResponse = await request(app).post(`/api/v1/patients/${ctx.patientId}/microbiology-samples`)
      .set(bearer(ctx.doctor.token)).send({ sample_date: dermToday(), encounter_id: visit.id, counts: { pg: 2 } });
    expect(microbiologyResponse.status).toBe(201);
    const microbiologySample = microbiologyResponse.body.data as { id: string; encounter_id: string };
    expect(microbiologySample.encounter_id).toBe(visit.id);
    const unauthorizedMicrobiologyUpdate = await request(app).put(`/api/v1/microbiology-samples/${microbiologySample.id}`)
      .set(bearer(ctx.otherDoctor.token)).send({ sample_date: dermToday(), counts: { pg: 3 } });
    expect(unauthorizedMicrobiologyUpdate.status).toBe(403);
    expect((await prisma.microbiologySample.findUniqueOrThrow({ where: { id: microbiologySample.id } })).counts).toEqual({ pg: 2 });
    const missingDermEpisode = await request(app).post(`/api/v1/patients/${ctx.patientId}/lesions`)
      .set(bearer(ctx.doctor.token)).send(LESION);
    expect(missingDermEpisode.status).toBe(409);
    const historicalDermLesion = await prisma.dermLesion.create({ data: {
      organization_id: ctx.organizationId, patient_id: ctx.patientId, number: 99001,
      body_site: 'trunk', side: 'left', view: 'back', pos_x: 0.42, pos_y: 0.37,
      lesion_type: 'naevus', size_mm: 4, colour: 'brown', created_by: ctx.doctor.id,
    } });
    expect((await request(app).get(`/api/v1/derm-lesions/${historicalDermLesion.id}`).set(bearer(ctx.doctor.token))).status).toBe(200);
    const historicalDermUpdate = await request(app).patch(`/api/v1/derm-lesions/${historicalDermLesion.id}`)
      .set(bearer(ctx.doctor.token)).send({ note: 'Unlinked historical update' });
    expect(historicalDermUpdate.status).toBe(409);
    const historicalDermDelete = await request(app).delete(`/api/v1/derm-lesions/${historicalDermLesion.id}`)
      .set(bearer(ctx.doctor.token));
    expect(historicalDermDelete.status).toBe(409);
    const historicalDermObservation = await request(app).post(`/api/v1/derm-lesions/${historicalDermLesion.id}/observations`)
      .set(bearer(ctx.doctor.token)).send({ observed_on: dermToday() });
    expect(historicalDermObservation.status).toBe(409);
    const historicalDermPhoto = await uploadPhoto(app, ctx.doctor.token, historicalDermLesion.id, { verbal_consent: 'true' });
    expect(historicalDermPhoto.status).toBe(409);
    const historicalDermBiopsy = await request(app).post(`/api/v1/derm-lesions/${historicalDermLesion.id}/biopsies`)
      .set(bearer(ctx.doctor.token)).send({ taken_on: dermToday(), method: 'punch' });
    expect(historicalDermBiopsy.status).toBe(409);
    expect((await prisma.dermLesion.findUniqueOrThrow({ where: { id: historicalDermLesion.id } })).note).toBeNull();
    expect((await prisma.dermLesion.findUniqueOrThrow({ where: { id: historicalDermLesion.id } })).deleted_at).toBeNull();
    expect(await prisma.dermLesionObservation.count({ where: { lesion_id: historicalDermLesion.id } })).toBe(0);
    expect(await prisma.dermLesionPhoto.count({ where: { lesion_id: historicalDermLesion.id } })).toBe(0);
    expect(await prisma.dermBiopsy.count({ where: { lesion_id: historicalDermLesion.id } })).toBe(0);
    const dermLesionResponse = await request(app).post(`/api/v1/patients/${ctx.patientId}/lesions`)
      .set(bearer(ctx.doctor.token)).send({ ...LESION, encounter_id: visit.id });
    expect(dermLesionResponse.status).toBe(201);
    const dermLesion = dermLesionResponse.body.data as { id: string };
    const dermDisposableLesionResponse = await request(app).post(`/api/v1/patients/${ctx.patientId}/lesions`)
      .set(bearer(ctx.doctor.token)).send({ ...LESION, pos_x: 0.51, encounter_id: visit.id });
    expect(dermDisposableLesionResponse.status).toBe(201);
    const dermDisposableLesion = dermDisposableLesionResponse.body.data as { id: string };
    const dermSettingsProcedure = await prisma.procedure.create({
      data: {
        organization_id: ctx.organizationId,
        encounter_id: visit.id,
        patient_id: ctx.patientId,
        provider_id: ctx.doctor.id,
        name: 'Dermatology laser session',
        unit_price: 0,
        total_price: 0,
        status: 'completed',
        performed_at: new Date(),
      },
    });
    const dentalChartResponse = await request(app).get(`/api/v1/patients/${ctx.patientId}/dental-chart`).set(bearer(ctx.doctor.token));
    expect(dentalChartResponse.status).toBe(200);
    const dentalChartId = dentalChartResponse.body.data.id as string;
    const missingDentalChartCreationContext = await request(app).post(`/api/v1/patients/${ctx.patientId}/dental-chart`)
      .set(bearer(ctx.otherDoctor.token)).send({ chart_type: 'adult' });
    expect(missingDentalChartCreationContext.status).toBe(409);
    expect(await prisma.dentalChart.count({ where: { patient_id: ctx.patientId } })).toBe(1);
    const dentalTooth = await prisma.toothRecord.findUniqueOrThrow({ where: { dental_chart_id_tooth_number: { dental_chart_id: dentalChartId, tooth_number: 3 } } });
    const missingDentalChartContext = await request(app).put(`/api/v1/dental-charts/${dentalChartId}`)
      .set(bearer(ctx.otherDoctor.token)).send({ notes: 'No visit context', expected_updated_at: await chartVersionOf(dentalChartId) });
    expect(missingDentalChartContext.status).toBe(409);
    const unauthorizedDentalChartWrite = await request(app).put(`/api/v1/dental-charts/${dentalChartId}`)
      .set(bearer(ctx.otherDoctor.token)).send({ notes: 'Nonresponsible provider', encounter_id: visit.id, expected_updated_at: await chartVersionOf(dentalChartId) });
    expect(unauthorizedDentalChartWrite.status).toBe(403);
    const missingDentalToothContext = await request(app).put(`/api/v1/teeth/${dentalTooth.id}`)
      .set(bearer(ctx.otherDoctor.token)).send({ expected_updated_at: dentalTooth.updated_at.toISOString(), status: 'present', notes: 'No visit context' });
    expect(missingDentalToothContext.status).toBe(409);
    const unauthorizedDentalToothWrite = await request(app).put(`/api/v1/teeth/${dentalTooth.id}`)
      .set(bearer(ctx.otherDoctor.token)).send({ expected_updated_at: dentalTooth.updated_at.toISOString(), status: 'present', notes: 'Nonresponsible provider', encounter_id: visit.id });
    expect(unauthorizedDentalToothWrite.status).toBe(403);
    const missingDentalContext = await request(app).post(`/api/v1/teeth/${dentalTooth.id}/conditions`)
      .set(bearer(ctx.otherDoctor.token)).send({ condition: 'caries', severity: 'mild', surfaces: ['O'] });
    expect(missingDentalContext.status).toBe(409);
    const unauthorizedDentalCondition = await request(app).post(`/api/v1/teeth/${dentalTooth.id}/conditions`)
      .set(bearer(ctx.otherDoctor.token)).send({ condition: 'caries', severity: 'mild', surfaces: ['O'], encounter_id: visit.id });
    expect(unauthorizedDentalCondition.status).toBe(403);
    expect(await prisma.toothCondition.count({ where: { encounter_id: visit.id } })).toBe(0);
    const responsibleDentalCondition = await request(app).post(`/api/v1/teeth/${dentalTooth.id}/conditions`)
      .set(bearer(ctx.doctor.token)).send({ condition: 'caries', severity: 'mild', surfaces: ['O'], encounter_id: visit.id });
    expect(responsibleDentalCondition.status).toBe(201);
    const dentalConditionId = responsibleDentalCondition.body.data.id as string;
    const dentalBulkTooth = await prisma.toothRecord.findUniqueOrThrow({ where: { dental_chart_id_tooth_number: { dental_chart_id: dentalChartId, tooth_number: 4 } } });
    const missingDentalBulkContext = await request(app).post(`/api/v1/dental-charts/${dentalChartId}/conditions/bulk`)
      .set(bearer(ctx.otherDoctor.token)).send({ tooth_ids: [dentalBulkTooth.id], condition: 'fracture', severity: 'mild' });
    expect(missingDentalBulkContext.status).toBe(409);
    const unauthorizedDentalBulk = await request(app).post(`/api/v1/dental-charts/${dentalChartId}/conditions/bulk`)
      .set(bearer(ctx.otherDoctor.token)).send({ tooth_ids: [dentalBulkTooth.id], condition: 'fracture', severity: 'mild', encounter_id: visit.id });
    expect(unauthorizedDentalBulk.status).toBe(403);
    expect(await prisma.toothCondition.count({ where: { tooth_record_id: dentalBulkTooth.id } })).toBe(0);
    const responsibleDentalBulk = await request(app).post(`/api/v1/dental-charts/${dentalChartId}/conditions/bulk`)
      .set(bearer(ctx.doctor.token)).send({ tooth_ids: [dentalBulkTooth.id], condition: 'fracture', severity: 'mild', encounter_id: visit.id });
    expect(responsibleDentalBulk.status).toBe(201);
    const dentalBulkConditionId = responsibleDentalBulk.body.data.items[0].id as string;
    const dentalStatusTooth = await prisma.toothRecord.findUniqueOrThrow({ where: { dental_chart_id_tooth_number: { dental_chart_id: dentalChartId, tooth_number: 5 } } });
    const missingBulkStatusContext = await request(app).post(`/api/v1/dental-charts/${dentalChartId}/teeth/status/bulk`)
      .set(bearer(ctx.otherDoctor.token)).send({ tooth_ids: [dentalStatusTooth.id], status: 'missing' });
    expect(missingBulkStatusContext.status).toBe(409);
    const unauthorizedBulkStatus = await request(app).post(`/api/v1/dental-charts/${dentalChartId}/teeth/status/bulk`)
      .set(bearer(ctx.otherDoctor.token)).send({ tooth_ids: [dentalStatusTooth.id], status: 'missing', encounter_id: visit.id });
    expect(unauthorizedBulkStatus.status).toBe(403);
    const unauthorizedDermLesion = await request(app).post(`/api/v1/patients/${ctx.patientId}/lesions`)
      .set(bearer(ctx.otherDoctor.token)).send({ ...LESION, encounter_id: visit.id });
    expect(unauthorizedDermLesion.status).toBe(403);
    expect(await prisma.dermLesion.count({ where: { patient_id: ctx.patientId, first_encounter_id: visit.id } })).toBe(2);
    const lesionVersion = (await prisma.dermLesion.findUniqueOrThrow({ where: { id: dermLesion.id } })).updated_at.toISOString();
    const unauthorizedDermLesionUpdate = await request(app).patch(`/api/v1/derm-lesions/${dermLesion.id}`)
      .set(bearer(ctx.otherDoctor.token)).send({ note: 'Unauthorized before takeover', expected_updated_at: lesionVersion });
    expect(unauthorizedDermLesionUpdate.status).toBe(403);
    const unauthorizedDermSettings = await request(app).put(`/api/v1/procedures/${dermSettingsProcedure.id}/derm-settings`)
      .set(bearer(ctx.otherDoctor.token)).send({ kind: 'laser', settings: { device: 'Alexandrite', wavelength_nm: 755, fluence_j_cm2: 20, spot_mm: 12, pulses: 300 }, lesion_ids: [dermLesion.id] });
    expect(unauthorizedDermSettings.status).toBe(403);
    const unauthorizedDermObservation = await request(app).post(`/api/v1/derm-lesions/${dermLesion.id}/observations`)
      .set(bearer(ctx.otherDoctor.token)).send({ observed_on: dermToday(), encounter_id: visit.id });
    expect(unauthorizedDermObservation.status).toBe(403);
    expect(await prisma.dermLesionObservation.count({ where: { lesion_id: dermLesion.id } })).toBe(0);
    const responsibleDermObservation = await request(app).post(`/api/v1/derm-lesions/${dermLesion.id}/observations`)
      .set(bearer(ctx.doctor.token)).send({ observed_on: dermToday(), encounter_id: visit.id, border_irregular: 'yes' });
    expect(responsibleDermObservation.status).toBe(201);
    const unauthorizedDermBiopsy = await request(app).post(`/api/v1/derm-lesions/${dermLesion.id}/biopsies`)
      .set(bearer(ctx.otherDoctor.token)).send({ taken_on: dermToday(), method: 'punch', encounter_id: visit.id });
    expect(unauthorizedDermBiopsy.status).toBe(403);
    expect(await prisma.dermBiopsy.count({ where: { lesion_id: dermLesion.id } })).toBe(0);
    const responsibleDermBiopsy = await request(app).post(`/api/v1/derm-lesions/${dermLesion.id}/biopsies`)
      .set(bearer(ctx.doctor.token)).send({ taken_on: dermToday(), method: 'punch', encounter_id: visit.id });
    expect(responsibleDermBiopsy.status).toBe(201);
    const dermBiopsy = responsibleDermBiopsy.body.data as { id: string };
    const responsibleDermResultBiopsy = await request(app).post(`/api/v1/derm-lesions/${dermLesion.id}/biopsies`)
      .set(bearer(ctx.doctor.token)).send({ taken_on: dermToday(), method: 'excisional', encounter_id: visit.id });
    expect(responsibleDermResultBiopsy.status).toBe(201);
    const dermResultBiopsy = responsibleDermResultBiopsy.body.data as { id: string };
    const missingPerioContext = await request(app).post(`/api/v1/patients/${ctx.patientId}/perio-exams`)
      .set(bearer(ctx.otherDoctor.token)).send({});
    expect(missingPerioContext.status).toBe(409);
    expect(await prisma.perioExam.count({ where: { patient_id: ctx.patientId } })).toBe(0);
    const unauthorizedPerioCreate = await request(app).post(`/api/v1/patients/${ctx.patientId}/perio-exams`)
      .set(bearer(ctx.otherDoctor.token)).send({ encounter_id: visit.id });
    expect(unauthorizedPerioCreate.status).toBe(403);
    expect(await prisma.perioExam.count({ where: { encounter_id: visit.id } })).toBe(0);
    const draftResponse = await request(app).post(`/api/v1/encounters/${visit.id}/prescriptions`)
      .set(bearer(ctx.doctor.token)).send({ items: [], notes: 'Original responsible provider draft' });
    expect(draftResponse.status).toBe(201);
    const prescriptionDraft = draftResponse.body.data as { id: string; updated_at: string; notes: string };
    const documentResponse = await uploadAs(app, ctx.doctor.token, {
      patient_id: ctx.patientId, category: 'other', encounter_id: visit.id,
    }, { buffer: pdf(), name: 'visit-record.pdf' });
    expect(documentResponse.status).toBe(201);
    const linkedDocument = documentResponse.body.data as { id: string; title: string | null };
    const archivedDocumentResponse = await uploadAs(app, ctx.doctor.token, {
      patient_id: ctx.patientId, category: 'other', encounter_id: visit.id,
    }, { buffer: pdf(), name: 'visit-record-archive.pdf' });
    expect(archivedDocumentResponse.status).toBe(201);
    const archivedDocument = archivedDocumentResponse.body.data as { id: string };
    expect((await request(app).delete(`/api/v1/documents/${archivedDocument.id}`).set(bearer(ctx.doctor.token))).status).toBe(200);
    const perioResponse = await request(app).post(`/api/v1/patients/${ctx.patientId}/perio-exams`)
      .set(bearer(ctx.doctor.token)).send({ encounter_id: visit.id });
    expect(perioResponse.status).toBe(201);
    const perioExam = perioResponse.body.data as { id: string };
    const discovery = await request(app).get('/api/v1/care-episodes/takeover-candidates').set(bearer(ctx.otherDoctor.token));
    expect(discovery.status).toBe(200);
    expect(discovery.body.data).toContainEqual({
      encounter_id: visit.id, encounter_number: visit.encounter_number,
      provider: expect.objectContaining({ first_name: expect.any(String) }),
    });
    expect(JSON.stringify(discovery.body.data)).not.toContain('Sensitive initial complaint');
    expect((await request(app).get(`/api/v1/encounters/${visit.id}`).set(bearer(ctx.otherDoctor.token))).status).toBe(404);
    expect((await request(app).get('/api/v1/care-episodes/takeover-candidates').set(bearer(ctx.ownerToken))).status).toBe(403);
    const context = await request(app).get(`/api/v1/care-episodes/encounters/${visit.id}/takeover-context`)
      .set(bearer(ctx.otherDoctor.token));
    if (context.status !== 200) throw new Error(JSON.stringify(context.body));
    expect(context.status).toBe(200);
    expect(context.body.data).toMatchObject({ encounter_id: visit.id, revision: 1, can_take_over: true });
    expect(JSON.stringify(context.body.data)).not.toContain('Sensitive initial complaint');

    const org = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { timezone: true } });
    const cacheDate = nowInZone(org.timezone).date;
    const takeoverCacheKeys = [
      appointmentsTodayKey(ctx.organizationId, activeEpisode.branch_id, cacheDate),
      slotsKey(ctx.organizationId, activeEpisode.branch_id, ctx.doctor.id, cacheDate, 30),
      `${dashboardPrefix(ctx.organizationId, activeEpisode.branch_id)}${cacheDate}:all`,
      patientProfileKey(ctx.organizationId, ctx.patientId),
      reportKey(ctx.organizationId, 'appointments', 'all', 'takeover-cache-check'),
    ];
    const otherTenantReportCache = reportKey('00000000-0000-4000-8000-0000000000ff', 'appointments', 'all', 'takeover-cache-check');
    await Promise.all([...takeoverCacheKeys, otherTenantReportCache].map((key) => redis.set(key, 'cached', 'EX', 600)));

    const input = { expected_revision: 1, idempotency_key: 'emergency-takeover-0001', reason: 'Covering an urgent provider absence', confirm: true };
    const taken = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
      .set(bearer(ctx.otherDoctor.token)).send(input);
    expect(taken.status).toBe(200);
    expect(taken.body.data).toMatchObject({ encounter_id: visit.id, responsible_provider_id: ctx.otherDoctor.id, revision: 2 });
    const visitAsOwner = await request(app).get(`/api/v1/encounters/${visit.id}`).set(bearer(ctx.ownerToken));
    const visitAsIncoming = await request(app).get(`/api/v1/encounters/${visit.id}`).set(bearer(ctx.otherDoctor.token));
    expect(visitAsOwner.status).toBe(200);
    expect(visitAsOwner.body.data.episode_can_edit).toBe(false);
    expect(visitAsIncoming.status).toBe(200);
    expect(visitAsIncoming.body.data.episode_can_edit).toBe(true);
    expect(await Promise.all(takeoverCacheKeys.map((key) => redis.exists(key)))).toEqual([0, 0, 0, 0, 0]);
    expect(await redis.exists(otherTenantReportCache)).toBe(1);

    const [episode, encounter, appointment] = await Promise.all([
      prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } }),
      prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } }),
      prisma.appointment.findUniqueOrThrow({ where: { id: visit.appointment_id! } }),
    ]);
    expect(episode).toMatchObject({ responsible_provider_id: ctx.otherDoctor.id, booked_provider_id: ctx.doctor.id,
      financial_provider_id: activeEpisode.financial_provider_id, revision: 2 });
    expect(encounter.provider_id).toBe(ctx.otherDoctor.id);
    expect(appointment.provider_id).toBe(ctx.otherDoctor.id);
    const notificationEvent = `care-episode:${episode.id}:responsibility:2`;
    const notifications = await prisma.notification.findMany({ where: { event_key: notificationEvent }, select: { user_id: true } });
    const notifiedUsers = notifications.map(({ user_id }) => user_id);
    expect(notifiedUsers).toEqual(expect.arrayContaining([ctx.doctor.id, ctx.otherDoctor.id, ctx.userId]));
    expect(episode.responsible_receptionist_id).toBe(ctx.receptionist.id);
    expect(notifiedUsers).toContain(ctx.receptionist.id);

    // The procedure execution-progress sub-action has its own provider-only branch in updateProcedure;
    // it must still honor the current responsible provider after takeover.
    const executionProgressBefore = await prisma.procedure.findUniqueOrThrow({ where: { id: dermSettingsProcedure.id } });
    const revokedExecutionProgress = await request(app).put(`/api/v1/procedures/${dermSettingsProcedure.id}`)
      .set(bearer(ctx.doctor.token)).send({ execution_progress: 'partial', expected_updated_at: executionProgressBefore.updated_at.toISOString() });
    expect([403, 404]).toContain(revokedExecutionProgress.status);
    expect((await prisma.procedure.findUniqueOrThrow({ where: { id: dermSettingsProcedure.id } })).execution_progress).toBe('completed');
    const currentExecutionProgress = await request(app).put(`/api/v1/procedures/${dermSettingsProcedure.id}`)
      .set(bearer(ctx.otherDoctor.token)).send({ execution_progress: 'partial', expected_updated_at: executionProgressBefore.updated_at.toISOString() });
    expect(currentExecutionProgress.status).toBe(200);
    expect((await prisma.procedure.findUniqueOrThrow({ where: { id: dermSettingsProcedure.id } })).execution_progress).toBe('partial');

    const revokedDentalChartWrite = await request(app).put(`/api/v1/dental-charts/${dentalChartId}`)
      .set(bearer(ctx.doctor.token)).send({ notes: 'Former provider', encounter_id: visit.id, expected_updated_at: await chartVersionOf(dentalChartId) });
    expect(revokedDentalChartWrite.status).toBe(403);
    expect((await prisma.dentalChart.findUniqueOrThrow({ where: { id: dentalChartId } })).notes).toBeNull();
    const currentDentalChartWrite = await request(app).put(`/api/v1/dental-charts/${dentalChartId}`)
      .set(bearer(ctx.otherDoctor.token)).send({ notes: 'Current provider', encounter_id: visit.id, expected_updated_at: await chartVersionOf(dentalChartId) });
    expect(currentDentalChartWrite.status).toBe(200);
    const latestDentalTooth = await prisma.toothRecord.findUniqueOrThrow({ where: { id: dentalTooth.id } });
    const revokedDentalToothWrite = await request(app).put(`/api/v1/teeth/${dentalTooth.id}`)
      .set(bearer(ctx.doctor.token)).send({ expected_updated_at: latestDentalTooth.updated_at.toISOString(), status: 'present', notes: 'Former provider', encounter_id: visit.id });
    expect(revokedDentalToothWrite.status).toBe(403);
    expect((await prisma.toothRecord.findUniqueOrThrow({ where: { id: dentalTooth.id } })).notes).toBeNull();
    const currentDentalToothWrite = await request(app).put(`/api/v1/teeth/${dentalTooth.id}`)
      .set(bearer(ctx.otherDoctor.token)).send({ expected_updated_at: latestDentalTooth.updated_at.toISOString(), status: 'present', notes: 'Current provider', encounter_id: visit.id });
    expect(currentDentalToothWrite.status).toBe(200);
    const revokedBulkStatus = await request(app).post(`/api/v1/dental-charts/${dentalChartId}/teeth/status/bulk`)
      .set(bearer(ctx.doctor.token)).send({ tooth_ids: [dentalStatusTooth.id], status: 'missing', encounter_id: visit.id });
    expect(revokedBulkStatus.status).toBe(403);
    expect((await prisma.toothRecord.findUniqueOrThrow({ where: { id: dentalStatusTooth.id } })).status).toBe('present');
    const currentBulkStatus = await request(app).post(`/api/v1/dental-charts/${dentalChartId}/teeth/status/bulk`)
      .set(bearer(ctx.otherDoctor.token)).send({ tooth_ids: [dentalStatusTooth.id], status: 'missing', encounter_id: visit.id });
    expect(currentBulkStatus.status).toBe(200);
    expect((await prisma.toothRecord.findUniqueOrThrow({ where: { id: dentalStatusTooth.id } })).status).toBe('missing');

    const revokedDentalCondition = await request(app).put(`/api/v1/tooth-conditions/${dentalConditionId}`)
      .set(bearer(ctx.doctor.token)).send({ description: 'Former provider edit' });
    expect(revokedDentalCondition.status).toBe(403);
    expect((await prisma.toothCondition.findUniqueOrThrow({ where: { id: dentalConditionId } })).description).toBeNull();
    const currentDentalCondition = await request(app).put(`/api/v1/tooth-conditions/${dentalConditionId}`)
      .set(bearer(ctx.otherDoctor.token)).send({ description: 'Current provider edit' });
    expect(currentDentalCondition.status).toBe(200);
    expect((await prisma.toothCondition.findUniqueOrThrow({ where: { id: dentalConditionId } })).description).toBe('Current provider edit');
    const revokedDentalBulkUpdate = await request(app).put(`/api/v1/tooth-conditions/${dentalBulkConditionId}`)
      .set(bearer(ctx.doctor.token)).send({ description: 'Former provider bulk-row edit' });
    expect(revokedDentalBulkUpdate.status).toBe(403);
    expect((await prisma.toothCondition.findUniqueOrThrow({ where: { id: dentalBulkConditionId } })).description).toBeNull();

    const revokedDermSettings = await request(app).put(`/api/v1/procedures/${dermSettingsProcedure.id}/derm-settings`)
      .set(bearer(ctx.doctor.token)).send({ kind: 'laser', settings: { device: 'Alexandrite', wavelength_nm: 755, fluence_j_cm2: 20, spot_mm: 12, pulses: 300 }, lesion_ids: [dermLesion.id] });
    expect(revokedDermSettings.status).toBe(403);
    expect(await prisma.dermProcedureSettings.findUnique({ where: { procedure_id: dermSettingsProcedure.id } })).toBeNull();
    const currentDermSettings = await request(app).put(`/api/v1/procedures/${dermSettingsProcedure.id}/derm-settings`)
      .set(bearer(ctx.otherDoctor.token)).send({ kind: 'laser', settings: { device: 'Alexandrite', wavelength_nm: 755, fluence_j_cm2: 20, spot_mm: 12, pulses: 300 }, lesion_ids: [dermLesion.id] });
    expect(currentDermSettings.status).toBe(200);
    expect(await prisma.dermProcedureSettings.findUnique({ where: { procedure_id: dermSettingsProcedure.id } })).not.toBeNull();

    const revokedVersion = (await prisma.dermLesion.findUniqueOrThrow({ where: { id: dermLesion.id } })).updated_at.toISOString();
    const revokedDermLesionUpdate = await request(app).patch(`/api/v1/derm-lesions/${dermLesion.id}`)
      .set(bearer(ctx.doctor.token)).send({ note: 'Unauthorized after takeover', expected_updated_at: revokedVersion });
    expect(revokedDermLesionUpdate.status).toBe(403);
    expect((await prisma.dermLesion.findUniqueOrThrow({ where: { id: dermLesion.id } })).note).toBeNull();
    const currentDermLesionUpdate = await request(app).patch(`/api/v1/derm-lesions/${dermLesion.id}`)
      .set(bearer(ctx.otherDoctor.token)).send({ note: 'Updated by current provider', expected_updated_at: revokedVersion });
    expect(currentDermLesionUpdate.status).toBe(200);
    const revokedDermLesionDelete = await request(app).delete(`/api/v1/derm-lesions/${dermDisposableLesion.id}`)
      .set(bearer(ctx.doctor.token));
    expect(revokedDermLesionDelete.status).toBe(403);
    expect((await prisma.dermLesion.findUniqueOrThrow({ where: { id: dermDisposableLesion.id } })).deleted_at).toBeNull();
    const currentDermLesionDelete = await request(app).delete(`/api/v1/derm-lesions/${dermDisposableLesion.id}`)
      .set(bearer(ctx.otherDoctor.token));
    expect(currentDermLesionDelete.status).toBe(200);
    expect((await prisma.dermLesion.findUniqueOrThrow({ where: { id: dermDisposableLesion.id } })).deleted_at).not.toBeNull();

    const oldDoctorWrite = await request(app).put(`/api/v1/encounters/${visit.id}`).set(bearer(ctx.doctor.token))
      .send({ chief_complaint: 'Attempt after takeover', expected_updated_at: await encounterVersionOf(visit.id) });
    // The prior provider's own-scope read is now hidden by the existing endpoint contract.
    expect(oldDoctorWrite.status).toBe(404);
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).chief_complaint).toBe('Sensitive initial complaint');
    const revokedSuggestionDismissal = await request(app).post(`/api/v1/encounters/${visit.id}/finding-suggestions/dismiss`)
      .set(bearer(ctx.doctor.token)).send({ rule_key: 'caries_enamel_smooth', tooth_number: 3 });
    expect(revokedSuggestionDismissal.status).toBe(404);
    expect(await prisma.findingSuggestionDismissal.count({ where: { encounter_id: visit.id } })).toBe(0);
    const currentSuggestionDismissal = await request(app).post(`/api/v1/encounters/${visit.id}/finding-suggestions/dismiss`)
      .set(bearer(ctx.otherDoctor.token)).send({ rule_key: 'caries_enamel_smooth', tooth_number: 3 });
    expect(currentSuggestionDismissal.status).toBe(201);
    expect(await prisma.findingSuggestionDismissal.count({ where: { encounter_id: visit.id } })).toBe(1);
    const revokedMicrobiologyUpdate = await request(app).put(`/api/v1/microbiology-samples/${microbiologySample.id}`)
      .set(bearer(ctx.doctor.token)).send({ sample_date: dermToday(), counts: { pg: 4 } });
    expect(revokedMicrobiologyUpdate.status).toBe(403);
    expect((await prisma.microbiologySample.findUniqueOrThrow({ where: { id: microbiologySample.id } })).counts).toEqual({ pg: 2 });
    const currentMicrobiologyUpdate = await request(app).put(`/api/v1/microbiology-samples/${microbiologySample.id}`)
      .set(bearer(ctx.otherDoctor.token)).send({ sample_date: dermToday(), counts: { pg: 3 } });
    expect(currentMicrobiologyUpdate.status).toBe(200);
    expect((await prisma.microbiologySample.findUniqueOrThrow({ where: { id: microbiologySample.id } })).counts).toEqual({ pg: 3 });
    const revokedDermObservation = await request(app).post(`/api/v1/derm-lesions/${dermLesion.id}/observations`)
      .set(bearer(ctx.doctor.token)).send({ observed_on: dermToday(), encounter_id: visit.id });
    expect(revokedDermObservation.status).toBe(403);
    expect(await prisma.dermLesionObservation.count({ where: { lesion_id: dermLesion.id } })).toBe(1);
    const currentDermObservation = await request(app).post(`/api/v1/derm-lesions/${dermLesion.id}/observations`)
      .set(bearer(ctx.otherDoctor.token)).send({ observed_on: dermToday(), encounter_id: visit.id, border_irregular: 'yes' });
    expect(currentDermObservation.status).toBe(201);
    const revokedDermBiopsy = await request(app).post(`/api/v1/derm-biopsies/${dermBiopsy.id}/cancel`)
      .set(bearer(ctx.doctor.token)).send({ reason: 'Unauthorized after takeover' });
    expect(revokedDermBiopsy.status).toBe(403);
    expect((await prisma.dermBiopsy.findUniqueOrThrow({ where: { id: dermBiopsy.id } })).status).toBe('awaiting_result');
    const currentDermBiopsy = await request(app).post(`/api/v1/derm-biopsies/${dermBiopsy.id}/cancel`)
      .set(bearer(ctx.otherDoctor.token)).send({ reason: 'Continuation by current provider' });
    expect(currentDermBiopsy.status).toBe(200);
    const revokedDermResult = await request(app).post(`/api/v1/derm-biopsies/${dermResultBiopsy.id}/result`)
      .set(bearer(ctx.doctor.token)).send({ resulted_on: dermToday(), diagnosis_text: 'Attempted old-provider result', margins: 'clear' });
    expect(revokedDermResult.status).toBe(403);
    expect((await prisma.dermBiopsy.findUniqueOrThrow({ where: { id: dermResultBiopsy.id } })).status).toBe('awaiting_result');
    expect(await prisma.dermLesion.findUniqueOrThrow({ where: { id: dermLesion.id } })).toMatchObject({ status: 'active', warning_abcde: true });
    const currentDermResult = await request(app).post(`/api/v1/derm-biopsies/${dermResultBiopsy.id}/result`)
      .set(bearer(ctx.otherDoctor.token)).send({ resulted_on: dermToday(), diagnosis_text: 'Current-provider result', margins: 'clear' });
    expect(currentDermResult.status).toBe(200);
    expect((await prisma.dermBiopsy.findUniqueOrThrow({ where: { id: dermResultBiopsy.id } })).status).toBe('resulted');
    expect(await prisma.dermLesion.findUniqueOrThrow({ where: { id: dermLesion.id } })).toMatchObject({ status: 'excised', warning_abcde: false });
    const revokedDermPhoto = await uploadPhoto(app, ctx.doctor.token, dermLesion.id, { encounter_id: visit.id, verbal_consent: 'true' });
    expect(revokedDermPhoto.status).toBe(403);
    expect(await prisma.dermLesionPhoto.count({ where: { lesion_id: dermLesion.id } })).toBe(0);
    expect(await prisma.dermPhotoConsent.count({ where: { patient_id: ctx.patientId } })).toBe(0);
    const currentDermPhoto = await uploadPhoto(app, ctx.otherDoctor.token, dermLesion.id, { encounter_id: visit.id, verbal_consent: 'true' });
    expect(currentDermPhoto.status).toBe(201);
    expect(await prisma.dermPhotoConsent.findMany({ where: { patient_id: ctx.patientId }, select: { recorded_by: true, verbal: true } }))
      .toEqual([{ recorded_by: ctx.otherDoctor.id, verbal: true }]);
    const dermPhotoId = currentDermPhoto.body.data.photo.id as string;
    const revokedDermPhotoRemoval = await request(app).delete(`/api/v1/derm-lesions/${dermLesion.id}/photos/${dermPhotoId}`)
      .set(bearer(ctx.doctor.token));
    expect(revokedDermPhotoRemoval.status).toBe(403);
    expect(await prisma.dermLesionPhoto.findUnique({ where: { id: dermPhotoId } })).not.toBeNull();
    const currentDermPhotoRemoval = await request(app).delete(`/api/v1/derm-lesions/${dermLesion.id}/photos/${dermPhotoId}`)
      .set(bearer(ctx.otherDoctor.token));
    expect(currentDermPhotoRemoval.status).toBe(200);
    expect(await prisma.dermLesionPhoto.findUnique({ where: { id: dermPhotoId } })).toBeNull();
    expect((await prisma.document.findUniqueOrThrow({ where: { id: currentDermPhoto.body.data.photo.document_id } })).archived_at).not.toBeNull();
    const revokedDermNotified = await request(app).post(`/api/v1/derm-biopsies/${dermResultBiopsy.id}/notified`)
      .set(bearer(ctx.doctor.token)).send({ patient_informed_on: dermToday(), patient_informed_how: 'phone' });
    expect(revokedDermNotified.status).toBe(403);
    expect((await prisma.dermBiopsy.findUniqueOrThrow({ where: { id: dermResultBiopsy.id } })).patient_informed_on).toBeNull();
    const currentDermNotified = await request(app).post(`/api/v1/derm-biopsies/${dermResultBiopsy.id}/notified`)
      .set(bearer(ctx.otherDoctor.token)).send({ patient_informed_on: dermToday(), patient_informed_how: 'phone' });
    expect(currentDermNotified.status).toBe(200);
    const revokedPrescriptionWrite = await request(app).put(`/api/v1/prescriptions/${prescriptionDraft.id}`)
      .set(bearer(ctx.doctor.token)).send({ expected_updated_at: prescriptionDraft.updated_at, notes: 'Unauthorized after takeover' });
    expect(revokedPrescriptionWrite.status).toBe(404);
    expect((await prisma.prescription.findUniqueOrThrow({ where: { id: prescriptionDraft.id } })).notes).toBe('Original responsible provider draft');
    const revokedDocumentWrite = await request(app).put(`/api/v1/documents/${linkedDocument.id}`)
      .set(bearer(ctx.doctor.token)).send({ title: 'Unauthorized document edit' });
    expect(revokedDocumentWrite.status).toBe(403);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: linkedDocument.id } })).title).toBe(linkedDocument.title);
    const revokedDocumentArchive = await request(app).delete(`/api/v1/documents/${linkedDocument.id}`).set(bearer(ctx.doctor.token));
    expect(revokedDocumentArchive.status).toBe(403);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: linkedDocument.id } })).archived_at).toBeNull();
    const revokedDocumentRestore = await request(app).post(`/api/v1/documents/${archivedDocument.id}/restore`).set(bearer(ctx.doctor.token));
    expect(revokedDocumentRestore.status).toBe(403);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: archivedDocument.id } })).archived_at).toBeInstanceOf(Date);
    const linkedDocumentCount = await prisma.document.count({ where: { encounter_id: visit.id } });
    const formerProviderUpload = await uploadAs(app, ctx.doctor.token, {
      patient_id: ctx.patientId, category: 'other', encounter_id: visit.id,
    }, { buffer: pdf(), name: 'former-provider-after-transfer.pdf' });
    expect(formerProviderUpload.status).toBe(403);
    expect(await prisma.document.count({ where: { encounter_id: visit.id } })).toBe(linkedDocumentCount);
    const currentProviderUpload = await uploadAs(app, ctx.otherDoctor.token, {
      patient_id: ctx.patientId, category: 'other', encounter_id: visit.id,
    }, { buffer: pdf(), name: 'current-provider-after-transfer.pdf' });
    expect(currentProviderUpload.status).toBe(201);
    expect(await prisma.document.count({ where: { encounter_id: visit.id } })).toBe(linkedDocumentCount + 1);
    const revokedPerioWrite = await request(app).put(`/api/v1/perio-exams/${perioExam.id}/teeth/11`)
      .set(bearer(ctx.doctor.token)).send({ notes: 'Unauthorized after takeover' });
    expect(revokedPerioWrite.status).toBe(403);

    const currentDoctorWrite = await request(app).put(`/api/v1/encounters/${visit.id}`).set(bearer(ctx.otherDoctor.token))
      .send({ chief_complaint: 'Continued under current provider', expected_updated_at: await encounterVersionOf(visit.id) });
    expect(currentDoctorWrite.status).toBe(200);
    const currentPrescriptionWrite = await request(app).put(`/api/v1/prescriptions/${prescriptionDraft.id}`)
      .set(bearer(ctx.otherDoctor.token)).send({ expected_updated_at: prescriptionDraft.updated_at, notes: 'Continued under current provider' });
    expect(currentPrescriptionWrite.status).toBe(200);
    const currentDocumentWrite = await request(app).put(`/api/v1/documents/${linkedDocument.id}`)
      .set(bearer(ctx.otherDoctor.token)).send({ title: 'Updated by current responsible provider' });
    expect(currentDocumentWrite.status).toBe(200);
    const currentPerioWrite = await request(app).put(`/api/v1/perio-exams/${perioExam.id}/teeth/11`)
      .set(bearer(ctx.otherDoctor.token)).send({ notes: 'Updated by current responsible provider' });
    expect(currentPerioWrite.status).toBe(200);

    const replay = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
      .set(bearer(ctx.otherDoctor.token)).send(input);
    expect(replay.status).toBe(200);
    expect(replay.body.data).toMatchObject({ responsible_provider_id: ctx.otherDoctor.id, revision: 2 });
    expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id, idempotency_key: input.idempotency_key } })).toBe(1);
    expect(await prisma.notification.count({ where: { event_key: notificationEvent } })).toBe(notifications.length);
  }, 60_000);

  it('protects periodontal exam actions and microbiology deletion after a handover', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId });
    const patientPath = `/api/v1/patients/${ctx.patientId}`;
    const original = bearer(ctx.doctor.token);
    const incoming = bearer(ctx.otherDoctor.token);
    const priorExam = await request(app).post(`${patientPath}/perio-exams`).set(original).send({ encounter_id: visit.id });
    expect(priorExam.status).toBe(201);
    const priorPath = `/api/v1/perio-exams/${priorExam.body.data.id}`;
    expect((await request(app).post(`${priorPath}/complete`).set(original)).status).toBe(200);

    const draft = await request(app).post(`${patientPath}/perio-exams`).set(original).send({ encounter_id: visit.id });
    expect(draft.status).toBe(201);
    const draftPath = `/api/v1/perio-exams/${draft.body.data.id}`;
    const copy = { source_exam_id: priorExam.body.data.id, layers: ['mobility'] };
    const sample = await request(app).post(`${patientPath}/microbiology-samples`).set(original)
      .send({ encounter_id: visit.id, sample_date: dermToday(), counts: { pg: 2 } });
    expect(sample.status).toBe(201);
    const samplePath = `/api/v1/microbiology-samples/${sample.body.data.id}`;

    setLimitOverride('care-episode-takeover', 100);
    try {
      const takeover = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`).set(incoming)
        .send({ expected_revision: 1, idempotency_key: 'takeover-periodontal-microbiology', reason: 'Covering provider absence', confirm: true });
      expect(takeover.status).toBe(200);
    } finally {
      setLimitOverride('care-episode-takeover', undefined);
    }

    const beforeDraft = await prisma.perioExam.findUniqueOrThrow({ where: { id: draft.body.data.id }, include: { teeth: true } });
    const beforeAssessment = await prisma.perioAssessment.findUniqueOrThrow({ where: { perio_exam_id: priorExam.body.data.id } });
    const beforeSample = await prisma.microbiologySample.findUniqueOrThrow({ where: { id: sample.body.data.id } });
    expect((await request(app).put(draftPath).set(original).send({ notes: 'Former provider change' })).status).toBe(403);
    expect((await request(app).post(`${draftPath}/complete`).set(original)).status).toBe(403);
    expect((await request(app).post(`${draftPath}/copy`).set(original).send(copy)).status).toBe(403);
    expect((await request(app).delete(`${draftPath}/copy?layers=mobility`).set(original)).status).toBe(403);
    expect((await request(app).delete(draftPath).set(original)).status).toBe(403);
    expect((await request(app).put(`${priorPath}/assessment`).set(original).send({ bone_loss_pct: 20 })).status).toBe(403);
    expect((await request(app).post(`${priorPath}/reopen`).set(bearer(ctx.ownerToken))).status).toBe(403);
    expect((await request(app).delete(samplePath).set(original)).status).toBe(403);
    expect(await prisma.perioExam.findUniqueOrThrow({ where: { id: beforeDraft.id }, include: { teeth: true } })).toEqual(beforeDraft);
    expect((await prisma.perioExam.findUniqueOrThrow({ where: { id: priorExam.body.data.id } })).status).toBe('completed');
    expect(await prisma.perioAssessment.findUniqueOrThrow({ where: { id: beforeAssessment.id } })).toEqual(beforeAssessment);
    expect(await prisma.microbiologySample.findUniqueOrThrow({ where: { id: beforeSample.id } })).toEqual(beforeSample);

    expect((await request(app).post(`${draftPath}/copy`).set(incoming).send(copy)).status).toBe(200);
    expect((await request(app).delete(`${draftPath}/copy?layers=mobility`).set(incoming)).status).toBe(200);
    expect((await request(app).put(`${priorPath}/assessment`).set(incoming).send({ bone_loss_pct: 20 })).status).toBe(200);
    expect((await request(app).delete(samplePath).set(incoming)).status).toBe(200);
    expect((await prisma.microbiologySample.findUniqueOrThrow({ where: { id: beforeSample.id } })).deleted_at).not.toBeNull();
  }, 60_000);

  it('refuses a queued takeover after the incoming provider loses the takeover grant', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    const permission = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'takeover' } });
    const roleGrant = await prisma.rolePermission.findUniqueOrThrow({
      where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: permission.id } },
    });
    const locked = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    }, { timeout: 60_000 });
    setLimitOverride('care-episode-takeover', 100);

    let revoked = false;
    let pending: PromiseLike<request.Response> | undefined;
    try {
      await locked.promise;
      pending = request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
        .set(bearer(ctx.otherDoctor.token))
        .send({ expected_revision: episode.revision, idempotency_key: 'takeover-grant-revoked', reason: 'Covering provider absence', confirm: true })
        .then((response) => response);
      await waitForEpisodeLockWaiters(1);
      await prisma.rolePermission.delete({
        where: { role_id_permission_id: { role_id: roleGrant.role_id, permission_id: roleGrant.permission_id } },
      });
      revoked = true;
      release.resolve();
      await holder;

      expect((await pending).status).toBe(403);
      expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).toMatchObject({
        responsible_provider_id: ctx.doctor.id, revision: episode.revision,
      });
      expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id, mode: 'emergency_takeover' } })).toBe(0);
    } finally {
      release.resolve();
      await holder.catch(() => undefined);
      if (pending) await Promise.resolve(pending).catch(() => undefined);
      if (revoked) await prisma.rolePermission.create({ data: roleGrant });
      setLimitOverride('care-episode-takeover', undefined);
    }
  }, 45_000);

  it('serializes a queued former-provider write behind takeover and refuses it after responsibility moves', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Race baseline complaint' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    // Earlier cases in this file exercise takeover too; isolate this test's actor from their 5/5 window.
    await redis.del(`rl:care-episode-takeover:${ctx.otherDoctor.id}`);
    setLimitOverride('care-episode-takeover', 100);
    const locked = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    }, { timeout: 60_000 });
    await locked.promise;

    const pendingRequests: Promise<unknown>[] = [];
    try {
      const takeoverPromise = request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
        .set(bearer(ctx.otherDoctor.token)).send({
          expected_revision: episode.revision,
          idempotency_key: 'takeover-write-lock-race-0001',
          reason: 'Controlled lock-order race for responsibility revocation',
          confirm: true,
        });
      pendingRequests.push(takeoverPromise);
      const earlyTakeover = await Promise.race([
        takeoverPromise.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyTakeover) {
        throw new Error(`Takeover returned before releasing the episode lock: ${earlyTakeover.response.status} ${JSON.stringify(earlyTakeover.response.body)}`);
      }
      await waitForEpisodeLockWaiters(1);
      const oldWritePromise = request(app).put(`/api/v1/encounters/${visit.id}`)
        .set(bearer(ctx.doctor.token)).send({ chief_complaint: 'Must not commit after takeover', expected_updated_at: await encounterVersionOf(visit.id) });
      pendingRequests.push(oldWritePromise);
      const earlyWrite = await Promise.race([
        oldWritePromise.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyWrite) {
        throw new Error(`Former-provider write returned before releasing the episode lock: ${earlyWrite.response.status} ${JSON.stringify(earlyWrite.response.body)}`);
      }

      release.resolve();
      await holder;
      const [taken, attemptedWrite] = await Promise.all([takeoverPromise, oldWritePromise]);
      expect(taken.status).toBe(200);
      expect([403, 404]).toContain(attemptedWrite.status);
      expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } }))
        .toMatchObject({ responsible_provider_id: ctx.otherDoctor.id, revision: episode.revision + 1 });
      expect(await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } }))
        .toMatchObject({ provider_id: ctx.otherDoctor.id, chief_complaint: 'Race baseline complaint' });
      expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id, mode: 'emergency_takeover' } })).toBe(1);
    } catch (error) {
      release.resolve();
      await holder.catch(() => undefined);
      await Promise.all(pendingRequests.map((pending) => pending.catch(() => undefined)));
      setLimitOverride('care-episode-takeover', undefined);
      throw error;
    }
    setLimitOverride('care-episode-takeover', undefined);
  }, 45_000);

  it('refuses a queued episode write when the responsible provider is deactivated before commit', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Membership revocation baseline' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    const locked = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    }, { timeout: 60_000 });
    await locked.promise;

    const pendingWrite = request(app).put(`/api/v1/encounters/${visit.id}`)
      .set(bearer(ctx.doctor.token)).send({ chief_complaint: 'Must not commit after deactivation', expected_updated_at: await encounterVersionOf(visit.id) }).then((response) => response);
    try {
      await waitForEpisodeLockWaiters(1);
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { status: 'inactive' } });
      release.resolve();
      await holder;
      const response = await pendingWrite;
      expect(response.status).toBe(403);
      expect(await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } }))
        .toMatchObject({ chief_complaint: 'Membership revocation baseline' });
      expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } }))
        .toMatchObject({ responsible_provider_id: ctx.doctor.id, revision: episode.revision });
    } finally {
      release.resolve();
      await holder.catch(() => undefined);
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { status: 'active' } });
    }
  }, 45_000);

  it('refuses a queued transfer withdrawal when its initiator is deactivated before commit', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Transfer withdrawal membership race' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    const created = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/provider-transfers`)
      .set(bearer(ctx.doctor.token)).send({
        expected_revision: episode.revision,
        target_user_id: ctx.otherDoctor.id,
        idempotency_key: 'revoked-transfer-withdrawal-0001',
        reason_category: 'coverage',
        reason: 'Do not allow withdrawal after membership revocation',
      });
    expect(created.status).toBe(200);

    const locked = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    }, { timeout: 60_000 });
    await locked.promise;

    const pendingWithdrawal = request(app).post(`/api/v1/care-episodes/transfers/${created.body.data.id}/withdraw`)
      .set(bearer(ctx.doctor.token)).send({}).then((response) => response);
    try {
      await waitForEpisodeLockWaiters(1);
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { status: 'inactive' } });
      release.resolve();
      await holder;
      const response = await pendingWithdrawal;
      expect(response.status).toBe(403);
      expect(await prisma.careEpisodeTransferOffer.findUniqueOrThrow({ where: { id: created.body.data.id } }))
        .toMatchObject({ status: 'pending' });
    } finally {
      release.resolve();
      await holder.catch(() => undefined);
      await pendingWithdrawal.catch(() => undefined);
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { status: 'active' } });
    }
  }, 45_000);

  it('serializes a queued dental chart write behind takeover and leaves shared chart unchanged', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Dental responsibility race' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    const chartResponse = await request(app).get(`/api/v1/patients/${ctx.patientId}/dental-chart`).set(bearer(ctx.doctor.token));
    expect(chartResponse.status).toBe(200);
    const chartId = chartResponse.body.data.id as string;
    const chartBefore = await prisma.dentalChart.findUniqueOrThrow({ where: { id: chartId } });

    await redis.del(`rl:care-episode-takeover:${ctx.otherDoctor.id}`);
    setLimitOverride('care-episode-takeover', 100);
    const locked = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    }, { timeout: 60_000 });
    await locked.promise;

    const pendingRequests: Promise<unknown>[] = [];
    try {
      const takeoverPromise = request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
        .set(bearer(ctx.otherDoctor.token)).send({
          expected_revision: episode.revision,
          idempotency_key: 'takeover-dental-chart-lock-race-0001',
          reason: 'Controlled dental chart lock-order race',
          confirm: true,
        });
      pendingRequests.push(takeoverPromise);
      const earlyTakeover = await Promise.race([
        takeoverPromise.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyTakeover) throw new Error(`Takeover returned before releasing the episode lock: ${earlyTakeover.response.status} ${JSON.stringify(earlyTakeover.response.body)}`);
      await waitForEpisodeLockWaiters(1);

      const oldWritePromise = request(app).put(`/api/v1/dental-charts/${chartId}`)
        .set(bearer(ctx.doctor.token)).send({ notes: 'Former provider write must not commit', encounter_id: visit.id, expected_updated_at: await chartVersionOf(chartId) });
      pendingRequests.push(oldWritePromise);
      const earlyWrite = await Promise.race([
        oldWritePromise.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyWrite) throw new Error(`Dental chart write returned before releasing the episode lock: ${earlyWrite.response.status} ${JSON.stringify(earlyWrite.response.body)}`);

      release.resolve();
      await holder;
      const [taken, attemptedWrite] = await Promise.all([takeoverPromise, oldWritePromise]);
      expect(taken.status).toBe(200);
      expect(attemptedWrite.status).toBe(403);
      expect((await prisma.dentalChart.findUniqueOrThrow({ where: { id: chartId } })).notes).toBe(chartBefore.notes);
      expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } }))
        .toMatchObject({ responsible_provider_id: ctx.otherDoctor.id, revision: episode.revision + 1 });
      expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id, mode: 'emergency_takeover' } })).toBe(1);
    } catch (error) {
      release.resolve();
      await holder.catch(() => undefined);
      await Promise.all(pendingRequests.map((pending) => pending.catch(() => undefined)));
      setLimitOverride('care-episode-takeover', undefined);
      throw error;
    }
    setLimitOverride('care-episode-takeover', undefined);
  }, 45_000);

  it('serializes queued procedure child update and removal behind takeover without changing the procedure', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Procedure responsibility race' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    const created = await request(app).post(`/api/v1/encounters/${visit.id}/procedures`)
      .set(bearer(ctx.doctor.token)).send({ name: 'Original procedure name', unit_price: '125.00' });
    expect(created.status).toBe(201);
    const procedureId = created.body.data.id as string;

    await redis.del(`rl:care-episode-takeover:${ctx.otherDoctor.id}`);
    setLimitOverride('care-episode-takeover', 100);
    const locked = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    }, { timeout: 60_000 });
    await locked.promise;

    const pendingRequests: Promise<unknown>[] = [];
    try {
      const takeover = request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
        .set(bearer(ctx.otherDoctor.token)).send({
          expected_revision: episode.revision,
          idempotency_key: 'takeover-procedure-child-lock-race-0001',
          reason: 'Controlled procedure child authorization race',
          confirm: true,
        });
      pendingRequests.push(takeover);
      const earlyTakeover = await Promise.race([
        takeover.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyTakeover) throw new Error(`Takeover returned before the episode unlock: ${earlyTakeover.response.status} ${JSON.stringify(earlyTakeover.response.body)}`);
      await waitForEpisodeLockWaiters(1);

      const formerProviderWrite = request(app).put(`/api/v1/procedures/${procedureId}`)
        .set(bearer(ctx.doctor.token)).send({ name: 'Must not commit after takeover' });
      pendingRequests.push(formerProviderWrite);
      const earlyWrite = await Promise.race([
        formerProviderWrite.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyWrite) throw new Error(`Procedure child write returned before the episode unlock: ${earlyWrite.response.status} ${JSON.stringify(earlyWrite.response.body)}`);
      await waitForEpisodeLockWaiters(2);
      const formerProviderRemove = request(app).post(`/api/v1/procedures/${procedureId}/remove`)
        .set(bearer(ctx.doctor.token)).send({ expected_updated_at: created.body.data.updated_at });
      pendingRequests.push(formerProviderRemove);
      const earlyRemove = await Promise.race([
        formerProviderRemove.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyRemove) throw new Error(`Procedure removal returned before the episode unlock: ${earlyRemove.response.status} ${JSON.stringify(earlyRemove.response.body)}`);
      await waitForEpisodeLockWaiters(3);

      release.resolve();
      await holder;
      const [taken, write, removed] = await Promise.all([takeover, formerProviderWrite, formerProviderRemove]);
      expect(taken.status).toBe(200);
      expect(write.status).toBe(403);
      expect(removed.status).toBe(403);
      expect(await prisma.procedure.findUniqueOrThrow({ where: { id: procedureId } }))
        .toMatchObject({ name: 'Original procedure name', removed_at: null });
      expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } }))
        .toMatchObject({ responsible_provider_id: ctx.otherDoctor.id, revision: episode.revision + 1 });
      expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id, mode: 'emergency_takeover' } })).toBe(1);
    } catch (error) {
      release.resolve();
      await holder.catch(() => undefined);
      await Promise.all(pendingRequests.map((pending) => pending.catch(() => undefined)));
      setLimitOverride('care-episode-takeover', undefined);
      throw error;
    }
    setLimitOverride('care-episode-takeover', undefined);
  }, 45_000);

  it('serializes queued diagnosis child update and removal behind takeover without changing the finding', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Diagnosis responsibility race' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    const created = await request(app).post(`/api/v1/encounters/${visit.id}/diagnoses`)
      .set(bearer(ctx.doctor.token)).send({ name: 'Original finding', type: 'primary' });
    expect(created.status).toBe(201);
    const diagnosisId = created.body.data.id as string;

    await redis.del(`rl:care-episode-takeover:${ctx.otherDoctor.id}`);
    setLimitOverride('care-episode-takeover', 100);
    const locked = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    }, { timeout: 60_000 });
    await locked.promise;

    const pendingRequests: Promise<unknown>[] = [];
    try {
      const takeover = request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
        .set(bearer(ctx.otherDoctor.token)).send({
          expected_revision: episode.revision,
          idempotency_key: 'takeover-diagnosis-child-lock-race-0001',
          reason: 'Controlled diagnosis child authorization race',
          confirm: true,
        });
      pendingRequests.push(takeover);
      const earlyTakeover = await Promise.race([
        takeover.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyTakeover) throw new Error(`Takeover returned before the episode unlock: ${earlyTakeover.response.status} ${JSON.stringify(earlyTakeover.response.body)}`);
      await waitForEpisodeLockWaiters(1);

      const formerProviderWrite = request(app).put(`/api/v1/diagnoses/${diagnosisId}`)
        .set(bearer(ctx.doctor.token)).send({ notes: 'Must not commit after takeover' });
      pendingRequests.push(formerProviderWrite);
      const earlyWrite = await Promise.race([
        formerProviderWrite.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyWrite) throw new Error(`Diagnosis child write returned before the episode unlock: ${earlyWrite.response.status} ${JSON.stringify(earlyWrite.response.body)}`);
      await waitForEpisodeLockWaiters(2);
      const formerProviderRemove = request(app).delete(`/api/v1/diagnoses/${diagnosisId}`)
        .set(bearer(ctx.doctor.token)).send({});
      pendingRequests.push(formerProviderRemove);
      const earlyRemove = await Promise.race([
        formerProviderRemove.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyRemove) throw new Error(`Diagnosis removal returned before the episode unlock: ${earlyRemove.response.status} ${JSON.stringify(earlyRemove.response.body)}`);
      await waitForEpisodeLockWaiters(3);

      release.resolve();
      await holder;
      const [taken, write, removed] = await Promise.all([takeover, formerProviderWrite, formerProviderRemove]);
      expect(taken.status).toBe(200);
      expect(write.status).toBe(403);
      expect(removed.status).toBe(403);
      expect(await prisma.diagnosis.findUniqueOrThrow({ where: { id: diagnosisId } }))
        .toMatchObject({ name: 'Original finding', notes: null, deleted_at: null });
      expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } }))
        .toMatchObject({ responsible_provider_id: ctx.otherDoctor.id, revision: episode.revision + 1 });
      expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id, mode: 'emergency_takeover' } })).toBe(1);
    } catch (error) {
      release.resolve();
      await holder.catch(() => undefined);
      await Promise.all(pendingRequests.map((pending) => pending.catch(() => undefined)));
      setLimitOverride('care-episode-takeover', undefined);
      throw error;
    }
    setLimitOverride('care-episode-takeover', undefined);
  }, 45_000);

  it('refuses a former-provider encounter completion queued behind takeover without creating an invoice', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Encounter completion responsibility race' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    await redis.del(`rl:care-episode-takeover:${ctx.otherDoctor.id}`);
    setLimitOverride('care-episode-takeover', 100);
    const locked = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    }, { timeout: 60_000 });
    await locked.promise;

    const pendingRequests: Promise<unknown>[] = [];
    try {
      const takeover = request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
        .set(bearer(ctx.otherDoctor.token)).send({
          expected_revision: episode.revision,
          idempotency_key: 'takeover-encounter-complete-lock-race-0001',
          reason: 'Controlled encounter completion authorization race',
          confirm: true,
        });
      pendingRequests.push(takeover);
      const earlyTakeover = await Promise.race([
        takeover.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyTakeover) throw new Error(`Takeover returned before the episode unlock: ${earlyTakeover.response.status} ${JSON.stringify(earlyTakeover.response.body)}`);
      await waitForEpisodeLockWaiters(1);

      const formerProviderCompletion = request(app).post(`/api/v1/encounters/${visit.id}/complete`)
        .set(bearer(ctx.doctor.token)).send({});
      pendingRequests.push(formerProviderCompletion);
      const earlyCompletion = await Promise.race([
        formerProviderCompletion.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyCompletion) throw new Error(`Encounter completion returned before the episode unlock: ${earlyCompletion.response.status} ${JSON.stringify(earlyCompletion.response.body)}`);
      await waitForEpisodeLockWaiters(2);

      release.resolve();
      await holder;
      const [taken, completed] = await Promise.all([takeover, formerProviderCompletion]);
      expect(taken.status).toBe(200);
      expect(completed.status).toBe(403);
      expect(await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } }))
        .toMatchObject({ status: 'in_progress', provider_id: ctx.otherDoctor.id });
      expect(await prisma.invoice.count({ where: { encounter_id: visit.id } })).toBe(0);
      expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id, mode: 'emergency_takeover' } })).toBe(1);
    } catch (error) {
      release.resolve();
      await holder.catch(() => undefined);
      await Promise.all(pendingRequests.map((pending) => pending.catch(() => undefined)));
      setLimitOverride('care-episode-takeover', undefined);
      throw error;
    }
    setLimitOverride('care-episode-takeover', undefined);
  }, 45_000);

  it('refuses former-provider visit-document correction and issue queued behind takeover', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Visit document responsibility race' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    const original = await request(app).post(`/api/v1/encounters/${visit.id}/visit-documents`)
      .set(bearer(ctx.doctor.token)).send({ kind: 'medical_report', body_en: 'Original issued report for the patient.' });
    expect(original.status).toBe(201);
    const documentId = original.body.data.id as string;

    await redis.del(`rl:care-episode-takeover:${ctx.otherDoctor.id}`);
    setLimitOverride('care-episode-takeover', 100);
    const locked = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    }, { timeout: 60_000 });
    await locked.promise;

    const pendingRequests: Promise<unknown>[] = [];
    try {
      const takeover = request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
        .set(bearer(ctx.otherDoctor.token)).send({
          expected_revision: episode.revision,
          idempotency_key: 'takeover-visit-document-lock-race-0001',
          reason: 'Controlled visit document authorization race',
          confirm: true,
        });
      pendingRequests.push(takeover);
      const earlyTakeover = await Promise.race([
        takeover.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyTakeover) throw new Error(`Takeover returned before the episode unlock: ${earlyTakeover.response.status} ${JSON.stringify(earlyTakeover.response.body)}`);
      await waitForEpisodeLockWaiters(1);

      const formerProviderCorrection = request(app).post(`/api/v1/visit-documents/${documentId}/correct`)
        .set(bearer(ctx.doctor.token)).send({ reason: 'Must not cancel after takeover' });
      pendingRequests.push(formerProviderCorrection);
      const earlyCorrection = await Promise.race([
        formerProviderCorrection.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyCorrection) throw new Error(`Document correction returned before the episode unlock: ${earlyCorrection.response.status} ${JSON.stringify(earlyCorrection.response.body)}`);
      await waitForEpisodeLockWaiters(2);

      const formerProviderIssue = request(app).post(`/api/v1/encounters/${visit.id}/visit-documents`)
        .set(bearer(ctx.doctor.token)).send({ kind: 'medical_report', body_en: 'Must not issue after takeover.' });
      pendingRequests.push(formerProviderIssue);
      const earlyIssue = await Promise.race([
        formerProviderIssue.then((response) => ({ response })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
      if (earlyIssue) throw new Error(`Document issue returned before the episode unlock: ${earlyIssue.response.status} ${JSON.stringify(earlyIssue.response.body)}`);
      await waitForEpisodeLockWaiters(3);

      release.resolve();
      await holder;
      const [taken, corrected, issued] = await Promise.all([takeover, formerProviderCorrection, formerProviderIssue]);
      expect(taken.status).toBe(200);
      expect([403, 404]).toContain(corrected.status);
      expect([403, 404]).toContain(issued.status);
      const preserved = await prisma.visitDocument.findUniqueOrThrow({ where: { id: documentId } });
      expect(preserved.status).toBe('issued');
      expect(preserved.body_en).toContain('Original issued report for the patient.');
      expect(await prisma.visitDocument.count({ where: { encounter_id: visit.id } })).toBe(1);
      expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id, mode: 'emergency_takeover' } })).toBe(1);
    } catch (error) {
      release.resolve();
      await holder.catch(() => undefined);
      await Promise.all(pendingRequests.map((pending) => pending.catch(() => undefined)));
      setLimitOverride('care-episode-takeover', undefined);
      throw error;
    }
    setLimitOverride('care-episode-takeover', undefined);
  }, 45_000);

  it('invalidates a queued transfer acceptance when takeover commits first', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Stale transfer acceptance race' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    const email = `stale-transfer-${Date.now()}@test.clinic`;
    const target = await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, email,
        password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'Stale', last_name: 'Target', is_provider: true,
        user_roles: { create: [{ role_id: ctx.roles.doctor }] },
      },
    });
    const targetToken = await loginAs(app, email);
    const offer = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/provider-transfers`)
      .set(bearer(ctx.doctor.token)).send({
        expected_revision: episode.revision, target_user_id: target.id, idempotency_key: 'stale-transfer-acceptance-0001',
        reason_category: 'coverage', reason: 'Offer that must not override an emergency takeover',
      });
    expect(offer.status).toBe(200);

    await redis.del(`rl:care-episode-takeover:${ctx.otherDoctor.id}`);
    setLimitOverride('care-episode-takeover', 100);
    const locked = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    }, { timeout: 60_000 });
    await locked.promise;
    const pending: Promise<unknown>[] = [];
    try {
      const takeover = request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
        .set(bearer(ctx.otherDoctor.token)).send({
          expected_revision: episode.revision, idempotency_key: 'takeover-before-transfer-acceptance-0001',
          reason: 'Emergency handover wins the queued offer race', confirm: true,
        }).then((response) => response);
      pending.push(takeover);
      await waitForEpisodeLockWaiters(1);
      const accept = request(app).post(`/api/v1/care-episodes/transfers/${offer.body.data.id}/accept`)
        .set(bearer(targetToken)).send({}).then((response) => response);
      pending.push(accept);
      await waitForEpisodeLockWaiters(2);

      release.resolve();
      await holder;
      const [taken, accepted] = await Promise.all([takeover, accept]);
      expect(taken.status).toBe(200);
      expect(accepted.status).toBe(409);
      expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } }))
        .toMatchObject({ responsible_provider_id: ctx.otherDoctor.id, revision: episode.revision + 1 });
      expect(await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).toMatchObject({ provider_id: ctx.otherDoctor.id });
      expect(await prisma.careEpisodeTransferOffer.findUniqueOrThrow({ where: { id: offer.body.data.id } }))
        .toMatchObject({ status: 'invalidated' });
      expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id, mode: 'emergency_takeover' } })).toBe(1);
      expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id, mode: 'provider_transfer' } })).toBe(0);
      expect(await prisma.notification.count({ where: { event_key: `care-episode:${episode.id}:responsibility:${episode.revision + 2}` } })).toBe(0);
    } catch (error) {
      release.resolve();
      await holder.catch(() => undefined);
      await Promise.all(pending.map((promise) => promise.catch(() => undefined)));
      setLimitOverride('care-episode-takeover', undefined);
      throw error;
    }
    setLimitOverride('care-episode-takeover', undefined);
  }, 45_000);

  it('invalidates queued transfer acceptance when the offer initiator is revoked first', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Transfer initiator revocation race' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    const offer = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/provider-transfers`)
      .set(bearer(ctx.doctor.token)).send({
        expected_revision: episode.revision, target_user_id: ctx.otherDoctor.id, idempotency_key: 'revoked-transfer-initiator-0001',
        reason_category: 'coverage', reason: 'Offer must not be accepted after its initiator is revoked',
      });
    expect(offer.status).toBe(200);

    const locked = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    }, { timeout: 60_000 });
    await locked.promise;
    let accept: Promise<any> | undefined;
    try {
      accept = request(app).post(`/api/v1/care-episodes/transfers/${offer.body.data.id}/accept`)
        .set(bearer(ctx.otherDoctor.token)).send({}).then((response) => response);
      await waitForEpisodeLockWaiters(1);
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { status: 'inactive' } });
      release.resolve();
      await holder;
      const response = await accept;
      expect(response.status).toBe(200);
      expect(response.body.data).toMatchObject({ id: offer.body.data.id, status: 'invalidated' });
      expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } }))
        .toMatchObject({ responsible_provider_id: ctx.doctor.id, revision: episode.revision });
      expect(await prisma.careEpisodeTransferOffer.findUniqueOrThrow({ where: { id: offer.body.data.id } }))
        .toMatchObject({ status: 'invalidated' });
      expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id, mode: 'provider_transfer' } })).toBe(0);
      expect(await prisma.notification.count({ where: { event_key: `care-episode:${episode.id}:responsibility:${episode.revision + 1}` } })).toBe(0);
    } finally {
      release.resolve();
      await holder.catch(() => undefined);
      if (accept) await accept.catch(() => undefined);
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { status: 'active' } });
    }
  }, 45_000);
});
