import request from 'supertest';
import app from '../../src/app';
import { runDemoClinic, OWNER_EMAIL } from '../../src/cli/demo-clinic';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit } from '../setup/audit';
import { loginAs, bearer } from '../setup/auth';

/**
 * #101: the demo clinic shipped a staff chat nobody could use. Access is not a role grant - `staff_chat:read` and
 * `staff_chat:send` enter a session from `organizations.staff_chat_enabled` and `users.staff_chat_enabled`, both default false
 * (065's opt-in), and `syncOwnerGrants` leaves those two pairs out of the owner role on purpose. So the seeded owner held
 * `staff_chat:manage` for the settings screen and answered 403 to all six chat routes, and the screen behind
 * `RequirePermission permission="staff_chat:read"` was unreachable for every role.
 *
 * This runs the seed the way `demo-clinic.ts` runs it and then uses the module as the seeded owner, which is what the walk did.
 */
const PASSWORD = 'Dem0-Clinic-Strong!';

const get = (path: string, token: string) => request(app).get(path).set(bearer(token));

describe('the demo clinic can use the staff chat it ships (#101)', () => {
  let ownerToken: string;
  let memberToken: string;
  let memberId: string;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    await runDemoClinic({ size: 'small', password: PASSWORD });
    ownerToken = await loginAs(app, OWNER_EMAIL, PASSWORD);
    memberToken = await loginAs(app, 'admin@demo.clinic.test', PASSWORD);
    memberId = (await prisma.user.findFirstOrThrow({ where: { email: 'admin@demo.clinic.test' }, select: { id: true } })).id;
  }, 180000);

  afterAll(async () => {
    await disconnectDb();
  });

  it('seeds the clinic and its staff opted in, so the session carries read and send', async () => {
    const org = await prisma.organization.findFirstOrThrow({ where: { name: 'Demo Dental Clinic' }, select: { staff_chat_enabled: true } });
    expect(org.staff_chat_enabled).toBe(true);
    const off = await prisma.user.count({ where: { email: { endsWith: '@demo.clinic.test' }, staff_chat_enabled: false } });
    expect(off).toBe(0);
  });

  it('answers the read routes for the owner, and the send route, instead of 403', async () => {
    for (const path of ['/api/v1/staff-chat/contacts', '/api/v1/staff-chat/conversations', '/api/v1/staff-chat/settings']) {
      expect({ path, status: (await get(path, ownerToken)).status }).toEqual({ path, status: 200 });
    }
    const contacts = await get('/api/v1/staff-chat/contacts', ownerToken);
    expect(contacts.body.data.items.length).toBeGreaterThan(0);
    // A conversation can be opened with a colleague and a message sent into it: the write half of the module.
    const opened = await request(app).post('/api/v1/staff-chat/conversations').set(bearer(ownerToken)).send({ member_id: memberId });
    expect(opened.status).toBe(201);
    // `service.open` answers the conversation itself, so the id is on `data`, not under a `conversation` key.
    const conversationId = opened.body.data.id as string;
    const sent = await request(app)
      .post(`/api/v1/staff-chat/conversations/${conversationId}/messages`)
      .set(bearer(ownerToken))
      .send({ body: 'Handover for tomorrow', client_id: '00000000-0000-4000-8000-000000000101' });
    expect(sent.status).toBe(201);
  });

  it('answers the same routes for a colleague, so the chat is not the owner\'s alone', async () => {
    expect((await get('/api/v1/staff-chat/contacts', memberToken)).status).toBe(200);
    expect((await get('/api/v1/staff-chat/conversations', memberToken)).status).toBe(200);
  });
});
