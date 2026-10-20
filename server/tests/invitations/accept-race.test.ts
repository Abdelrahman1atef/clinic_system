import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { outbox } from '../../src/shared/mailer';

/**
 * Audit 2026-10-19 (P3; MVP v1.26 §6 rule 25): the invitation link was read, then deleted after the password was set —
 * two requests with the same link both set a password and both signed in. The link is now spent in one step first.
 */
describe('accepting one invitation twice at once (audit P3)', () => {
  let ctx: SeededContext;
  let token: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('lets exactly one of two parallel accepts through', async () => {
    outbox.length = 0;
    const invited = await request(app).post('/api/v1/users/invitations').set(bearer(token)).send({ first_name: 'Rami', last_name: 'Nasser', email: 'rami@clinic.test', role_ids: [ctx.roles.receptionist] });
    expect(invited.status).toBe(201);
    const link = outbox.find((m) => m.to === 'rami@clinic.test')?.text.match(/\/invite\?token=([\w-]+)/)?.[1];
    expect(link).toBeDefined();
    const accept = (password: string) => request(app).post('/api/public/invitations/accept').send({ token: link, password });
    const answers = await Promise.all([accept('First-Choice7'), accept('Second-Choice7')]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 400]);
  });
});
