import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import { resetDb, disconnectDb, prisma } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext, ADMIN_PASSWORD } from '../setup/auth';

/**
 * MVP v1.29 §6 rule 26 (project audit AUD-04, AUD-05): a person's e-mail is stored and compared in lower case — before,
 * `POST /users` kept capitals, so `Sara@x.com` could not sign in as `sara@x.com` and an invitation for `sara@x.com`
 * created a second account for the same mailbox. And an unknown e-mail costs the same bcrypt round as a wrong password.
 */
describe('e-mail case and sign-in timing (audit AUD-04, AUD-05)', () => {
  let ctx: SeededContext;
  let token: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('stores a new user e-mail in lower case and signs in whatever the case typed', async () => {
    const created = await request(app)
      .post('/api/v1/users')
      .set(bearer(token))
      .send({ branch_id: ctx.branchId, role_ids: [ctx.roles.receptionist], email: 'Sara.Case@Test.Clinic', password: ADMIN_PASSWORD, first_name: 'Sara', last_name: 'Case' });
    expect(created.status).toBe(201);
    const row = await prisma.user.findUnique({ where: { id: created.body.data.id }, select: { email: true } });
    expect(row?.email).toBe('sara.case@test.clinic');
    const signIn = await request(app).post('/api/v1/auth/login').send({ email: 'SARA.CASE@test.clinic', password: ADMIN_PASSWORD });
    expect(signIn.status).toBe(200);
  });

  it('signs in and resets a row written with capitals before the rule', async () => {
    await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'Legacy.User@Test.Clinic',
        password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'Legacy', last_name: 'User',
        user_roles: { create: [{ role_id: ctx.roles.receptionist }] },
      },
    });
    expect((await request(app).post('/api/v1/auth/login').send({ email: 'legacy.user@test.clinic', password: ADMIN_PASSWORD })).status).toBe(200);
    resetOutbox();
    expect((await request(app).post('/api/v1/auth/forgot-password').send({ email: 'LEGACY.user@test.clinic' })).status).toBe(200);
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe('Legacy.User@Test.Clinic');
  });

  it('refuses an invitation or a new user for an address taken in other capitals', async () => {
    const invite = await request(app)
      .post('/api/v1/users/invitations')
      .set(bearer(token))
      .send({ first_name: 'Dup', last_name: 'Licate', email: 'sara.CASE@test.clinic', role_ids: [ctx.roles.doctor] });
    expect(invite.status).toBe(409);
    const create = await request(app)
      .post('/api/v1/users')
      .set(bearer(token))
      .send({ branch_id: ctx.branchId, role_ids: [ctx.roles.doctor], email: 'LEGACY.USER@test.clinic', password: ADMIN_PASSWORD, first_name: 'Dup', last_name: 'Two' });
    expect(create.status).toBe(409);
  });

  it('lets a user keep their own address in other capitals', async () => {
    const legacy = await prisma.user.findFirstOrThrow({ where: { email: 'Legacy.User@Test.Clinic' } });
    const res = await request(app).put(`/api/v1/users/${legacy.id}`).set(bearer(token)).send({ email: 'legacy.user@test.clinic' });
    expect(res.status).toBe(200);
  });

  it('spends a bcrypt round on an unknown e-mail too', async () => {
    const compare = jest.spyOn(bcrypt, 'compare');
    try {
      const res = await request(app).post('/api/v1/auth/login').send({ email: 'nobody@test.clinic', password: 'Whatever-1' });
      expect(res.status).toBe(401);
      expect(compare).toHaveBeenCalledTimes(1);
    } finally {
      compare.mockRestore();
    }
  });

  it('answers 400, not 500, to a password that is not a string', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'nobody@test.clinic', password: { $ne: '' } });
    expect(res.status).toBe(400);
  });
});
