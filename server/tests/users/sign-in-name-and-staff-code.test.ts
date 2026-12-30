import request from 'supertest';
import app from '../../src/app';
import * as auditRepository from '../../src/modules/audit/audit.repository';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD } from '../setup/auth';

/**
 * 064 (owner 2026-12-30, Telegram 310508076): the sign-in name replaces the e-mail as the identifier, the e-mail becomes
 * optional, and a member carries a staff code per branch — one code in each branch, shown in the audit trail beside the
 * operation, and deliberately not the institution's employee number.
 *
 * The four properties that would each be a silent defect if they broke: a name signs a person in; an address still does
 * (nobody who existed before names did is locked out); a code is unique inside its branch and free across branches; and an
 * audit entry carries the code the actor had in the branch it happened in.
 */
describe('sign-in name and branch staff code (064)', () => {
  let ctx: SeededContext;
  let token: string;

  const create = (body: Record<string, unknown>) => request(app).post('/api/v1/users').set(bearer(token)).send({ branch_id: ctx.branchId, password: ADMIN_PASSWORD, ...body });
  const signIn = (body: Record<string, unknown>) => request(app).post('/api/v1/auth/login').send({ password: ADMIN_PASSWORD, ...body });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('creates a member with a sign-in name and no e-mail at all, and that name signs them in', async () => {
    const created = await create({ username: 'sara.ali', first_name: 'Sara', last_name: 'Ali', role_ids: [ctx.roles.receptionist] });
    expect(created.status).toBe(201);
    expect(created.body.data.username).toBe('sara.ali');
    // No address was given, so the clinic holds none — never an empty string standing in for one.
    expect(created.body.data.email).toBeNull();

    const signInResult = await signIn({ identifier: 'SARA.Ali' });
    expect(signInResult.status).toBe(200);
    expect(signInResult.body.data.user.email).toBeNull();
  });

  it('still signs in by e-mail, for a person who existed before names did', async () => {
    // A person whose sign-in name is set (the fixture's Owner) signs in with the name…
    const viaName = await signIn({ identifier: 'admin' });
    expect(viaName.status).toBe(200);
    const viaEmail = await signIn({ identifier: ADMIN_EMAIL });
    expect(viaEmail.status).toBe(200);
    // And the field an older client still sends is accepted too.
    const viaLegacyField = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(viaLegacyField.status).toBe(200);
  });

  it('refuses a sign-in name another person already has, and keeps a person with neither name nor address out', async () => {
    const taken = await create({ username: 'sara.ali', first_name: 'Other', last_name: 'Sara', role_ids: [ctx.roles.doctor] });
    expect(taken.status).toBe(409);
    expect((taken.body.error as { field: string }[])?.[0]?.field).toBe('username');

    // A person with neither a sign-in name nor an address cannot be identified at all.
    const nothing = await create({ first_name: 'No', last_name: 'Name', role_ids: [ctx.roles.doctor] });
    expect(nothing.status).toBe(400);
  });

  it('gives a create that names no sign-in name the address’s local part, so an older client keeps working', async () => {
    const created = await create({ email: 'Older.Client@Test.Clinic', first_name: 'Older', last_name: 'Client', role_ids: [ctx.roles.doctor] });
    expect(created.status).toBe(201);
    expect(created.body.data.username).toBe('older.client');
    expect((await signIn({ identifier: 'older.client' })).status).toBe(200);
  });

  it('keeps a staff code unique inside its branch and free in another branch', async () => {
    const otherBranch = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Second', code: 'SECOND' } });
    const first = await create({ username: 'code.one', staff_code: 'R-07', first_name: 'Code', last_name: 'One', role_ids: [ctx.roles.receptionist] });
    expect(first.status).toBe(201);
    expect(first.body.data.staff_codes).toEqual([{ branch_id: ctx.branchId, code: 'R-07' }]);

    // The same code in the same branch is refused — the code answers for one person in that branch.
    const clash = await create({ username: 'code.two', staff_code: 'r-07', first_name: 'Code', last_name: 'Two', role_ids: [ctx.roles.receptionist] });
    expect(clash.status).toBe(409);

    // The same code in another branch is exactly what a per-branch code is for.
    const elsewhere = await create({ username: 'code.three', branch_id: otherBranch.id, staff_code: 'R-07', first_name: 'Code', last_name: 'Three', role_ids: [ctx.roles.receptionist] });
    expect(elsewhere.status).toBe(201);
    expect(elsewhere.body.data.staff_codes).toEqual([{ branch_id: otherBranch.id, code: 'R-07' }]);
  });

  it('refuses a code for a branch the member does not work in', async () => {
    const otherBranch = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Third', code: 'THIRD' } });
    const res = await create({
      username: 'code.four',
      staff_codes: [{ branch_id: otherBranch.id, code: 'X-1' }],
      first_name: 'Code',
      last_name: 'Four',
      role_ids: [ctx.roles.receptionist],
    });
    expect(res.status).toBe(400);
  });

  it('writes the actor’s staff code of that branch into the audit entry, and keeps it after the code changes', async () => {
    // The Owner carries a code in the main branch.
    const own = await request(app)
      .put(`/api/v1/users/${ctx.userId}`)
      .set(bearer(token))
      .send({ staff_codes: [{ branch_id: ctx.branchId, code: 'OWN-01' }] });
    expect(own.status).toBe(200);
    expect(own.body.data.staff_codes).toEqual([{ branch_id: ctx.branchId, code: 'OWN-01' }]);

    // A later operation of the same actor is stamped with it.
    const target = await create({ username: 'stamped.member', first_name: 'Stamped', last_name: 'Member', role_ids: [ctx.roles.doctor] });
    expect(target.status).toBe(201);

    // The entry a write records carries it. Written through the repository the queue's worker uses, so the assertion is
    // about the resolution itself and never about a queue's timing.
    const entry = await auditRepository.create({
      organization_id: ctx.organizationId,
      branch_id: ctx.branchId,
      user_id: ctx.userId,
      action: 'update',
      entity_type: 'user',
      entity_id: ctx.userId,
      description: 'user.updated',
    });
    expect(entry?.actor_staff_code).toBe('OWN-01');

    // Changing the code afterwards does not rewrite what the entry says: the entry is frozen.
    await request(app).put(`/api/v1/users/${ctx.userId}`).set(bearer(token)).send({ staff_codes: [{ branch_id: ctx.branchId, code: 'OWN-99' }] });
    const again = await prisma.auditLog.findUnique({ where: { id: entry!.id } });
    expect(again?.actor_staff_code).toBe('OWN-01');
  });

  it('keeps the employee number apart from the staff code', async () => {
    const created = await create({
      username: 'both.numbers',
      employee_number: 'EMP-100',
      staff_code: 'R-100',
      first_name: 'Both',
      last_name: 'Numbers',
      role_ids: [ctx.roles.receptionist],
    });
    expect(created.status).toBe(201);
    expect(created.body.data.employee_number).toBe('EMP-100');
    expect(created.body.data.staff_codes).toEqual([{ branch_id: ctx.branchId, code: 'R-100' }]);
  });
});
