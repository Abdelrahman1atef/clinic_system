import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import appPrisma from '../../src/config/db';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, sameSite, sessionCookieOf, ADMIN_EMAIL, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { createClinic, addMembership } from '../setup/identity';
import { identityOf } from '../setup/mfa';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import * as identityService from '../../src/modules/identity/identity.service';
import { checkIdentities } from '../../src/cli/identity-check';
import { startAudit, waitForAudit } from '../setup/audit';

/**
 * 035 (MVP v1.31 §6 rules 28–33): one person, several clinics — the identity migration's shape, sign-in with the chooser
 * and the last-used clinic, switching, isolation between the person's clinics, one password and lock-out for the person,
 * inviting a person who already has an account, the sign-in e-mail, and the console's shared-factor rule.
 */
const DOCTOR = 'yara@clinic.test';
let smile: SeededContext;
let bright: Awaited<ReturnType<typeof createClinic>>;
let doctorSmile: string;
let doctorBright: string;
let doctorIdentity: string;

const login = (email: string, password = ADMIN_PASSWORD) => request(app).post('/api/v1/auth/login').send({ email, password });

beforeAll(async () => {
  await resetDb();
  await startAudit();
  smile = await seedOrgBranchAdmin();
  bright = await createClinic('Bright Clinic');
  doctorSmile = (await createUserWithRoles(app, smile, ['doctor'], DOCTOR)).userId;
  doctorIdentity = await identityOf(doctorSmile);
  doctorBright = (await addMembership(doctorIdentity, bright, ['doctor'])).id;
});
afterAll(disconnectDb);
beforeEach(() => resetOutbox());

describe('the migration and the database trigger', () => {
  it('gives every staff row its person with the same id and e-mail', async () => {
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: smile.userId }, include: { identity: true } });
    expect(owner.identity_id).toBe(owner.id);
    expect(owner.identity.email).toBe(ADMIN_EMAIL);
    expect(await bcrypt.compare(ADMIN_PASSWORD, owner.identity.password_hash!)).toBe(true);
  });

  it('makes the person for a staff row created the old way, refuses a known e-mail, and adds a membership by identity', async () => {
    const created = await prisma.user.create({ data: { organization_id: bright.organizationId, branch_id: bright.branchId, email: 'new.person@clinic.test', password_hash: 'h', first_name: 'N', last_name: 'P' } });
    expect(created.identity_id).toBe(created.id);
    expect(await prisma.identity.findUnique({ where: { id: created.id } })).toMatchObject({ email: 'new.person@clinic.test', password_hash: 'h' });
    await expect(
      prisma.user.create({ data: { organization_id: bright.organizationId, branch_id: bright.branchId, email: ADMIN_EMAIL, password_hash: 'h', first_name: 'X', last_name: 'Y' } })
    ).rejects.toThrow();
    expect(await prisma.user.count({ where: { identity_id: doctorIdentity } })).toBe(2);
  });

  it('keeps identities out of the application role entirely', async () => {
    await expect(appPrisma.$queryRaw`SELECT count(*) FROM identities`).rejects.toThrow(/permission denied/i);
  });

  it('passes the check tool (one person per staff row, no drift, no orphan)', async () => {
    const report = await checkIdentities(prisma);
    expect(report).toMatchObject({ phase: 'after', orphan_identities: 0, email_drift: 0, problems: [] });
    expect(report.multi_clinic_people).toBeGreaterThanOrEqual(1);
  });
});

describe('signing in once', () => {
  it('opens a single-membership account as before (no chooser)', async () => {
    const res = await login(ADMIN_EMAIL);
    expect(res.status).toBe(200);
    expect(res.body.data.user.organization_id).toBe(smile.organizationId);
  });

  it('opens the last-used clinic for a person in two clinics', async () => {
    await prisma.identity.update({ where: { id: doctorIdentity }, data: { last_membership_id: doctorBright } });
    const res = await login(DOCTOR);
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ id: doctorBright, organization_id: bright.organizationId });
  });

  it('offers the chooser when no clinic was used before; the choice is single use and opens that clinic', async () => {
    await prisma.identity.update({ where: { id: doctorIdentity }, data: { last_membership_id: null } });
    const res = await login(DOCTOR);
    expect(res.status).toBe(200);
    expect(res.headers['set-cookie']).toBeUndefined();
    const { token, memberships } = res.body.data.choose;
    expect(memberships.map((m: { user_id: string }) => m.user_id).sort()).toEqual([doctorSmile, doctorBright].sort());
    expect(memberships[0]).toMatchObject({ organization: expect.objectContaining({ name: expect.any(String) }), roles: ['doctor'] });

    const stranger = await request(app).post('/api/v1/auth/choose').set(sameSite()).send({ token, user_id: smile.userId });
    expect(stranger.status).toBe(400);
    const again = await login(DOCTOR);
    const chosen = await request(app).post('/api/v1/auth/choose').set(sameSite()).send({ token: again.body.data.choose.token, user_id: doctorSmile });
    expect(chosen.status).toBe(200);
    expect(chosen.body.data.user.organization_id).toBe(smile.organizationId);
    expect(sessionCookieOf(chosen)).toMatch(/^clinic_rt=/);
    const reused = await request(app).post('/api/v1/auth/choose').set(sameSite()).send({ token: again.body.data.choose.token, user_id: doctorSmile });
    expect(reused.status).toBe(400);
    expect((await prisma.identity.findUniqueOrThrow({ where: { id: doctorIdentity } })).last_membership_id).toBe(doctorSmile);
  });

  it('does not offer an inactive membership', async () => {
    await prisma.user.update({ where: { id: doctorBright }, data: { status: 'inactive' } });
    await prisma.identity.update({ where: { id: doctorIdentity }, data: { last_membership_id: null } });
    const res = await login(DOCTOR);
    expect(res.body.data.user?.id).toBe(doctorSmile);
    await prisma.user.update({ where: { id: doctorBright }, data: { status: 'active' } });
  });
});

describe('switching clinic', () => {
  it('lists the person’s clinics and switches with a new session, ending this browser’s session', async () => {
    await prisma.identity.update({ where: { id: doctorIdentity }, data: { last_membership_id: doctorSmile } });
    const signIn = await login(DOCTOR);
    const cookie = sessionCookieOf(signIn);
    const list = await request(app).get('/api/v1/auth/memberships').set(bearer(signIn.body.data.token));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data.find((m: { current: boolean }) => m.current).user_id).toBe(doctorSmile);

    const switched = await request(app).post('/api/v1/auth/switch').set(bearer(signIn.body.data.token)).set(sameSite()).set('Cookie', cookie).send({ user_id: doctorBright });
    expect(switched.status).toBe(200);
    expect(switched.body.data.user.organization_id).toBe(bright.organizationId);
    const old = await request(app).post('/api/v1/auth/refresh').set(sameSite()).set('Cookie', cookie).send({});
    expect(old.status).toBe(401);
    // Recorded in both clinics (the audit queue writes after the response).
    expect(await waitForAudit({ organization_id: smile.organizationId, description: 'auth.switch_out', entity_id: doctorSmile })).toBeTruthy();
    expect(await waitForAudit({ organization_id: bright.organizationId, description: 'auth.switch_in', entity_id: doctorBright })).toBeTruthy();
  });

  it('refuses a membership of another person', async () => {
    const token = await loginAs(app, DOCTOR);
    const res = await request(app).post('/api/v1/auth/switch').set(bearer(token)).set(sameSite()).send({ user_id: smile.userId });
    expect(res.status).toBe(404);
  });

  it('keeps each clinic’s records apart for the same person', async () => {
    await prisma.identity.update({ where: { id: doctorIdentity }, data: { last_membership_id: doctorBright } });
    const brightToken = (await login(DOCTOR)).body.data.token as string;
    const patient = await prisma.patient.create({ data: { organization_id: smile.organizationId, branch_id: smile.branchId, patient_number: 'S-1', first_name: 'Smile', last_name: 'Patient', phone: '+966511111111' } });
    expect((await request(app).get(`/api/v1/patients/${patient.id}`).set(bearer(brightToken))).status).toBe(404);
    const users = await request(app).get('/api/v1/users').set(bearer(brightToken));
    if (users.status === 200) expect(users.body.data.every((u: { organization_id: string }) => u.organization_id === bright.organizationId)).toBe(true);
  });
});

describe('one password, one lock-out, one factor for the person', () => {
  it('a password change in one clinic ends the sessions of the other and opens both with the new password', async () => {
    await prisma.identity.update({ where: { id: doctorIdentity }, data: { last_membership_id: doctorBright } });
    const inBright = await login(DOCTOR);
    const brightCookie = sessionCookieOf(inBright);
    await prisma.identity.update({ where: { id: doctorIdentity }, data: { last_membership_id: doctorSmile } });
    const inSmile = await login(DOCTOR);
    const changed = await request(app)
      .post('/api/v1/auth/change-password')
      .set(bearer(inSmile.body.data.token))
      .send({ current_password: ADMIN_PASSWORD, new_password: 'NewPassword456' });
    expect(changed.status).toBe(200);
    expect((await request(app).post('/api/v1/auth/refresh').set(sameSite()).set('Cookie', brightCookie).send({})).status).toBe(401);
    expect((await login(DOCTOR, 'NewPassword456')).status).toBe(200);
    expect((await login(DOCTOR, ADMIN_PASSWORD)).status).toBe(401);
    await prisma.identity.update({ where: { id: doctorIdentity }, data: { password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4) } });
  });

  it('refuses a clinic’s reset of a factor the person shares with another clinic', async () => {
    const brightOwner = await prisma.user.create({
      data: { organization_id: bright.organizationId, branch_id: bright.branchId, email: 'owner@bright.test', password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'B', last_name: 'Owner', user_roles: { create: [{ role_id: bright.roles.owner }] } },
    });
    const token = await loginAs(app, 'owner@bright.test');
    const res = await request(app).post(`/api/v1/users/${doctorBright}/factor/reset`).set(bearer(token)).send({});
    expect(res.status).toBe(409);
    expect(res.body.error?.code ?? res.body.message).toBeTruthy();
    expect(brightOwner.identity_id).toBe(brightOwner.id);
  });
});

describe('inviting a person who already has an account', () => {
  let nourIdentity: string;
  let invitedId: string;
  let inviteToken = '';

  beforeAll(async () => {
    const nour = await prisma.user.create({ data: { organization_id: bright.organizationId, branch_id: bright.branchId, email: 'nour@bright.test', password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'Nour', last_name: 'H' } });
    nourIdentity = nour.identity_id;
  });

  const tokenOfMail = () => /token=([A-Za-z0-9_-]+)/.exec(outbox.find((m) => m.kind === 'staff_invitation_existing')?.text ?? '')?.[1] ?? '';

  it('creates a pending membership of that person and asks them to sign in to accept', async () => {
    const ownerToken = await loginAs(app);
    const res = await request(app).post('/api/v1/users/invitations').set(bearer(ownerToken)).send({ email: 'nour@bright.test', first_name: 'Nour', last_name: 'H', role_ids: [smile.roles.receptionist] });
    expect(res.status).toBe(201);
    invitedId = res.body.data.id;
    expect(await prisma.user.findUniqueOrThrow({ where: { id: invitedId } })).toMatchObject({ identity_id: nourIdentity, status: 'invited' });
    inviteToken = tokenOfMail();
    const info = await request(app).get('/api/public/invitations').query({ token: inviteToken });
    expect(info.status).toBe(200);
    expect(info.body.data).toMatchObject({ existing_account: true });
  });

  it('keeps the link on a wrong password and accepts with the person’s own password', async () => {
    const token = inviteToken;
    const wrong = await request(app).post('/api/public/invitations/accept').send({ token, password: 'WrongPassword1' });
    expect(wrong.status).toBe(401);
    const ok = await request(app).post('/api/public/invitations/accept').send({ token, password: ADMIN_PASSWORD });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.organization_id).toBe(smile.organizationId);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: invitedId } })).status).toBe('active');
    expect(await bcrypt.compare(ADMIN_PASSWORD, (await prisma.identity.findUniqueOrThrow({ where: { id: nourIdentity } })).password_hash!)).toBe(true);
  });

  it('turns a direct staff create for a known person into an invitation (D13), and refuses a second invitation of a member', async () => {
    const ownerToken = await loginAs(app);
    const direct = await request(app).post('/api/v1/users').set(bearer(ownerToken)).send({ email: 'owner@bright.test', first_name: 'X', last_name: 'Y', password: 'Password123', role_ids: [smile.roles.receptionist], branch_id: smile.branchId });
    // D13: no answer tells the clinic that this person has an account elsewhere - the request became an invitation.
    expect(direct.status).toBe(201);
    expect(direct.body.data.status).toBe('invited');
    expect(outbox.some((m) => m.kind === 'staff_invitation_existing' && m.to === 'owner@bright.test')).toBe(true);
    const member = await request(app).post('/api/v1/users/invitations').set(bearer(ownerToken)).send({ email: 'nour@bright.test', first_name: 'Nour', last_name: 'H', role_ids: [smile.roles.receptionist] });
    expect(member.status).toBe(409);
  });
});

describe('the sign-in e-mail', () => {
  it('is changed by the person with their password, in every clinic, and the old address is told', async () => {
    await prisma.identity.update({ where: { id: doctorIdentity }, data: { last_membership_id: doctorSmile } });
    const token = (await login(DOCTOR)).body.data.token as string;
    const wrong = await request(app).put('/api/v1/users/me/sign-in-email').set(bearer(token)).send({ email: 'yara.new@clinic.test', current_password: 'Nope12345' });
    expect(wrong.status).toBe(400);
    const ok = await request(app).put('/api/v1/users/me/sign-in-email').set(bearer(token)).send({ email: 'yara.new@clinic.test', current_password: ADMIN_PASSWORD });
    expect(ok.status).toBe(200);
    expect((await prisma.user.findMany({ where: { identity_id: doctorIdentity } })).map((u) => u.email)).toEqual(['yara.new@clinic.test', 'yara.new@clinic.test']);
    expect(outbox.some((m) => m.kind === 'sign_in_email_changed' && m.to === DOCTOR)).toBe(true);
    expect((await login('yara.new@clinic.test')).status).toBe(200);
  });

  it('cannot be changed by a clinic while the person belongs to another clinic', async () => {
    const ownerToken = await loginAs(app);
    const res = await request(app).put(`/api/v1/users/${doctorSmile}`).set(bearer(ownerToken)).send({ email: 'other@clinic.test' });
    expect(res.status).toBe(409);
  });
});

describe('deleting a clinic', () => {
  it('anonymises the person only once no live membership is left', async () => {
    expect(await identityService.anonymiseIfOrphan(doctorIdentity)).toBe(false);
    const lonely = await prisma.user.create({ data: { organization_id: bright.organizationId, branch_id: bright.branchId, email: 'lonely@bright.test', password_hash: 'h', first_name: 'L', last_name: 'P' } });
    await prisma.user.update({ where: { id: lonely.id }, data: { email: `deleted+${lonely.id}@deleted.invalid` } });
    expect(await identityService.anonymiseIfOrphan(lonely.identity_id)).toBe(true);
    expect(await prisma.identity.findUniqueOrThrow({ where: { id: lonely.identity_id } })).toMatchObject({ status: 'inactive', password_hash: null, anonymised_at: expect.any(Date) });
  });
});

/** Finish plan B2 (audit SEC-04, MVP §6 rule 32): a membership still waiting for its person's acceptance changes nothing for their real clinic. */
describe('a pending invitation from another clinic (SEC-04)', () => {
  let person: string;
  let realMembership: string;
  let pendingMembership: string;

  beforeAll(async () => {
    realMembership = (await createUserWithRoles(app, smile, ['doctor'], 'sec04@clinic.test')).userId;
    person = await identityOf(realMembership);
    pendingMembership = (await addMembership(person, bright, ['doctor'], 'invited')).id;
  });

  it('the real clinic can still reset the factor and change the sign-in details while the invitation waits', async () => {
    const ownerToken = await loginAs(app);
    const reset = await request(app).post(`/api/v1/users/${realMembership}/factor/reset`).set(bearer(ownerToken));
    expect(reset.status).not.toBe(409);
    const email = await request(app).put(`/api/v1/users/${realMembership}`).set(bearer(ownerToken)).send({ email: 'sec04.renamed@clinic.test' });
    expect(email.status).toBe(200);
  });

  it('no administrator can open the pending membership by hand - only the person accepting does', async () => {
    const brightOwner = await createUserWithRoles(app, { ...smile, organizationId: bright.organizationId, branchId: bright.branchId, roles: bright.roles }, ['owner']);
    const res = await request(app).put(`/api/v1/users/${pendingMembership}`).set(bearer(brightOwner.token)).send({ status: 'active' });
    expect(res.status).toBe(409);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: pendingMembership } })).status).toBe('invited');
  });
});
