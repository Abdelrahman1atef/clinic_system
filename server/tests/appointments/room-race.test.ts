import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { msg } from '../setup/i18n';
import * as repo from '../../src/modules/appointment/appointment.repository';

/**
 * Audit G7 (MVP §5 rule 7, §21 case 1): the booking lock was per provider and day, and the room's capacity was checked under it only - two DIFFERENT
 * providers booking the same room at the same time each held their own lock, each read the room as free, and both got in (a room of capacity 1
 * held two appointments). A booking or a move that names a room now also takes a lock per room and day. The interleaving is forced, not timed:
 * every booking's check inside its transaction waits (up to 700 ms) until a second one has reached its check; with only provider locks both reach
 * it together and both pass, with the room lock the second cannot reach it until the first has committed.
 */
describe('room capacity under simultaneous bookings (audit G7)', () => {
  let ctx: SeededContext;
  let token: string;
  let room1: { id: string };
  let room2: { id: string };
  let patients: string[] = [];
  let providers: { id: string }[] = [];
  const sunday = nextDate(0);

  const patient = async () =>
    (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-ROOM-${Math.random().toString(36).slice(2, 8)}`, first_name: 'Omar', last_name: 'Saleh', phone: '+966500003000' } })).id;
  const book = (i: number, body: Record<string, unknown>) =>
    request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patients[i], provider_id: providers[i].id, date: sunday, ...body });
  // 079: a guarded write names the version it read. Read straight from the row so the repo spies below see only the request's own read.
  const version = async (id: string) => (await prisma.appointment.findUniqueOrThrow({ where: { id } })).updated_at.toISOString();
  const move = async (id: string, body: Record<string, unknown>) =>
    request(app).put(`/api/v1/appointments/${id}`).set(bearer(token)).send({ expected_updated_at: await version(id), ...body });
  const inRoom = (room_id: string, start_time: string) =>
    prisma.appointment.count({ where: { room_id, date: new Date(`${sunday}T00:00:00Z`), start_time, status: { in: ['scheduled', 'confirmed'] } } });

  /** Every check made inside a booking transaction waits for the next one to arrive (or 700 ms), so simultaneous bookings really are. */
  const meetInsideTheirTransactions = (together: number) => {
    const real = repo.findProviderBookings;
    let arrived = 0;
    const waiting: (() => void)[] = [];
    jest.spyOn(repo, 'findProviderBookings').mockImplementation((async (...args: Parameters<typeof real>) => {
      if (args[3] !== undefined) {
        arrived += 1;
        if (arrived >= together) waiting.splice(0).forEach((release) => release());
        else await new Promise<void>((resolve) => { waiting.push(resolve); setTimeout(resolve, 700); });
      }
      return real(...args);
    }) as never);
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    room1 = seeded.room1; // capacity 1
    room2 = seeded.room2; // capacity 2
    providers = [await seedProvider(app, ctx), await seedProvider(app, ctx), await seedProvider(app, ctx)];
    patients = [await patient(), await patient(), await patient()];
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(disconnectDb);

  it('lets only one of two providers book a room of capacity 1 at the same time', async () => {
    meetInsideTheirTransactions(2);
    const [a, b] = await Promise.all([book(0, { start_time: '09:00', room_id: room1.id }), book(1, { start_time: '09:00', room_id: room1.id })]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect([a, b].find((r) => r.status === 409)?.body.message).toBe(msg('errors.room_occupied'));
    expect(await inRoom(room1.id, '09:00')).toBe(1);
  });

  it('admits as many as the capacity and no more (capacity 2, three providers at once)', async () => {
    meetInsideTheirTransactions(2);
    const results = await Promise.all([0, 1, 2].map((i) => book(i, { start_time: '10:00', room_id: room2.id })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 409]);
    expect(await inRoom(room2.id, '10:00')).toBe(2);
  });

  it('does not make bookings of different rooms wait for each other', async () => {
    meetInsideTheirTransactions(2);
    const [a, b] = await Promise.all([book(0, { start_time: '11:00', room_id: room1.id }), book(1, { start_time: '11:00', room_id: room2.id })]);
    expect([a.status, b.status]).toEqual([201, 201]);
  });

  it('lets only one of two moves into the same room and time through', async () => {
    const x = (await book(0, { start_time: '09:30' })).body.data as { id: string };
    const y = (await book(1, { start_time: '10:30' })).body.data as { id: string };
    meetInsideTheirTransactions(2);
    const [a, b] = await Promise.all([move(x.id, { start_time: '11:30', room_id: room1.id }), move(y.id, { start_time: '11:30', room_id: room1.id })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a, b].find((r) => r.status === 409)?.body.message).toBe(msg('errors.room_occupied'));
    expect(await inRoom(room1.id, '11:30')).toBe(1);
  });
});
