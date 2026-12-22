import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * 079 #146 (T127, §6.4): a visit write whose answer is lost must not be applied twice. The person sees an error, retries, and the retry
 * carries the same `Idempotency-Key` - so the procedure that was already recorded is replayed, not billed a second time, and a key reused
 * for a different request is refused rather than quietly attached to the patient's bill.
 */
describe('a procedure recorded once, however many times its answer is lost (T127)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const owner = (method: 'get' | 'post' | 'put', url: string, body?: Record<string, unknown>, key?: string) => {
    const r = request(app)[method](`/api/v1/${url}`).set(bearer(ctx.ownerToken));
    if (key) r.set('Idempotency-Key', key);
    return body ? r.send(body) : r;
  };

  const openVisit = async () => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-IDEM-${seq}`, first_name: 'Idem', last_name: `Patient${seq}`, phone: `+9665000621${String(seq).padStart(2, '0')}` },
    });
    return startVisit(app, ctx.ownerToken, { patient_id: patient.id, chief_complaint: 'Pain' });
  };

  const filling = { name: 'Filling', unit_price: '250.00' };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('the same key with the same request records one line and answers with it again', async () => {
    const visit = await openVisit();
    const first = await owner('post', `encounters/${visit.id}/procedures`, filling, 'idem-proc-0001');
    expect(first.status).toBe(201);
    const writtenAt = (await prisma.procedure.findFirstOrThrow({ where: { encounter_id: visit.id } })).updated_at.toISOString();
    // 200, not 201: this call created nothing, and a client must not read the answer as a second charge.
    const second = await owner('post', `encounters/${visit.id}/procedures`, filling, 'idem-proc-0001');
    expect(second.status).toBe(200);
    expect((second.body.data as { id: string }).id).toBe((first.body.data as { id: string }).id);
    const rows = await prisma.procedure.findMany({ where: { encounter_id: visit.id } });
    expect(rows).toHaveLength(1);
    // The replay is not a second save: the row was not written again.
    expect(rows[0].updated_at.toISOString()).toBe(writtenAt);
  });

  it('the same key with one detail changed is refused, and the first line stands', async () => {
    const visit = await openVisit();
    const first = await owner('post', `encounters/${visit.id}/procedures`, filling, 'idem-proc-0002');
    expect(first.status).toBe(201);
    // One field different - the price - is a different request under the same key.
    const reused = await owner('post', `encounters/${visit.id}/procedures`, { ...filling, unit_price: '251.00' }, 'idem-proc-0002');
    expect(reused.status).toBe(409);
    expect(reused.body.message).toBe(msg('errors.idempotency_key_reused'));
    const rows = await prisma.procedure.findMany({ where: { encounter_id: visit.id } });
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].unit_price)).toBe(250);
  });

  it('two callers on the same visit holding one key at the same instant record one line (the visit lock serialises them)', async () => {
    const visit = await openVisit();
    const [a, b] = await Promise.all([
      owner('post', `encounters/${visit.id}/procedures`, filling, 'idem-proc-0003'),
      owner('post', `encounters/${visit.id}/procedures`, filling, 'idem-proc-0003'),
    ]);
    // One call records the line (201); the other is a replay of it (200), never a second charge.
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect((a.body.data as { id: string }).id).toBe((b.body.data as { id: string }).id);
    expect(await prisma.procedure.count({ where: { encounter_id: visit.id } })).toBe(1);
  });

  it('the same key on two visits at once records one line and refuses the other, never handing over the other visit\'s line', async () => {
    // Different visits take different visit locks, so the two calls are not serialised. Either the insert or the re-read decides; what the
    // case pins is the outcome - one line, one refusal - not which of the two paths got there.
    const [a, b] = [await openVisit(), await openVisit()];
    const [first, second] = await Promise.all([
      owner('post', `encounters/${a.id}/procedures`, filling, 'idem-proc-0004'),
      owner('post', `encounters/${b.id}/procedures`, filling, 'idem-proc-0004'),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    const refused = first.status === 409 ? first : second;
    expect(refused.body.message).toBe(msg('errors.idempotency_key_reused'));
    expect(await prisma.procedure.count({ where: { idempotency_key: 'idem-proc-0004' } })).toBe(1);
  });

  it('a replay of a line that was removed is refused, not handed back', async () => {
    const visit = await openVisit();
    const made = await owner('post', `encounters/${visit.id}/procedures`, filling, 'idem-proc-0005');
    expect(made.status).toBe(201);
    const removed = await owner('post', `procedures/${(made.body.data as { id: string }).id}/remove`, {});
    expect(removed.status).toBeLessThan(300);
    const retry = await owner('post', `encounters/${visit.id}/procedures`, filling, 'idem-proc-0005');
    expect(retry.status).toBe(409);
    expect(retry.body.message).toBe(msg('errors.idempotency_key_removed'));
    expect(await prisma.procedure.count({ where: { encounter_id: visit.id } })).toBe(1);
  });

  it('a caller that sends no key behaves as before: a second request is a second line', async () => {
    const visit = await openVisit();
    const first = await owner('post', `encounters/${visit.id}/procedures`, filling);
    const second = await owner('post', `encounters/${visit.id}/procedures`, filling);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect((first.body.data as { id: string }).id).not.toBe((second.body.data as { id: string }).id);
    expect(await prisma.procedure.count({ where: { encounter_id: visit.id } })).toBe(2);
  });

  it('a key too short to be a key is refused before anything is recorded', async () => {
    const visit = await openVisit();
    const refused = await owner('post', `encounters/${visit.id}/procedures`, filling, 'short');
    expect(refused.status).toBe(400);
    expect(await prisma.procedure.count({ where: { encounter_id: visit.id } })).toBe(0);
  });
  /**
   * 079 #146 (T127): the same protection for a finding. A duplicated finding is wrong rather than expensive, but a retry after a lost
   * answer must still not record it twice - and a reused key is refused in the same shape, so a client handles one thing.
   */
  describe('a finding recorded once, however many times its answer is lost', () => {
    const caries = { name: 'Caries', kind: 'diagnosis' };

    it('the same key with the same finding records one and answers 200 on the replay', async () => {
      const visit = await openVisit();
      const first = await owner('post', `encounters/${visit.id}/diagnoses`, caries, 'idem-find-0001');
      expect(first.status).toBe(201);
      const second = await owner('post', `encounters/${visit.id}/diagnoses`, caries, 'idem-find-0001');
      expect(second.status).toBe(200);
      expect((second.body.data as { id: string }).id).toBe((first.body.data as { id: string }).id);
      expect(await prisma.diagnosis.count({ where: { encounter_id: visit.id } })).toBe(1);
    });

    it('the same key with a different finding is refused and the first one stands', async () => {
      const visit = await openVisit();
      expect((await owner('post', `encounters/${visit.id}/diagnoses`, caries, 'idem-find-0002')).status).toBe(201);
      const reused = await owner('post', `encounters/${visit.id}/diagnoses`, { ...caries, name: 'Pulpitis' }, 'idem-find-0002');
      expect(reused.status).toBe(409);
      expect(reused.body.message).toBe(msg('errors.idempotency_key_reused'));
      expect(await prisma.diagnosis.count({ where: { encounter_id: visit.id } })).toBe(1);
    });

    it('a chronic condition retried with the same key records one finding, and the patient's list is not touched twice', async () => {
      const visit = await openVisit();
      const chronic = { name: 'Diabetes', kind: 'chronic_condition' };
      const first = await owner('post', `encounters/${visit.id}/diagnoses`, chronic, 'idem-find-0003');
      expect(first.status).toBe(201);
      const patientId = (await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).patient_id;
      const listAfterFirst = (await prisma.patient.findUniqueOrThrow({ where: { id: patientId } })).chronic_conditions;
      const second = await owner('post', `encounters/${visit.id}/diagnoses`, chronic, 'idem-find-0003');
      expect(second.status).toBe(200);
      expect(await prisma.diagnosis.count({ where: { encounter_id: visit.id } })).toBe(1);
      expect((await prisma.patient.findUniqueOrThrow({ where: { id: patientId } })).chronic_conditions).toEqual(listAfterFirst);
    });

    it('a caller that sends no key behaves as before: a second request is a second finding', async () => {
      const visit = await openVisit();
      expect((await owner('post', `encounters/${visit.id}/diagnoses`, caries)).status).toBe(201);
      expect((await owner('post', `encounters/${visit.id}/diagnoses`, caries)).status).toBe(201);
      expect(await prisma.diagnosis.count({ where: { encounter_id: visit.id } })).toBe(2);
    });
  });
});
