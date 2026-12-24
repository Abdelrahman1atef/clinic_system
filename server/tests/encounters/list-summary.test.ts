import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { asOrg, seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, type SeededContext } from '../setup/auth';
import { seedBranchCalendar } from '../setup/scheduling';
import * as encounterService from '../../src/modules/encounter/encounter.service';
import { excerptOf, SUMMARY_EXCERPT_LENGTH } from '../../src/modules/encounter/encounter.service';

/**
 * MVP v1.63.15 (§9 rule 32), the clinic tester's note *a summary and the notes beside each visit* and an audit finding: the visit list returned the raw
 * `clinical_notes` and `examination_notes` of every row to everyone who could read the visit (an assistant on an open branch visit included). A list row now carries
 * neither field, for any role; `summary=true` adds `{ excerpt, diagnoses }` - the excerpt only for Encounters Read `all` (Owner, Admin) and the visit's own
 * provider, cut on the server; the diagnosis names come in the reader's language. The detail endpoint is unchanged.
 */
type Row = Record<string, unknown> & { id: string; summary?: { excerpt: string | null; diagnoses: string[] } };

describe('the visit list: no raw notes, and a short summary beside each visit (v1.63.15)', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let adminToken: string;
  let doctor1: { userId: string; token: string };
  let doctor2: { userId: string; token: string };
  let assistantToken: string;
  let patientId: string;
  let visitA: string; // doctor 1, open, long notes with line breaks + exam notes, two live diagnoses and a removed one
  let visitB: string; // doctor 2, open, short notes
  let visitC: string; // doctor 1, completed, examination notes only
  let visitD: string; // doctor 1, completed, no notes at all, no diagnosis

  const LONG = `Pain on the lower right side for three days.\n\n${'The patient describes a sharp pain that worsens with cold drinks and at night. '.repeat(6)}END`;
  const list = async (token: string, query = '', language = 'en') => {
    const res = await request(app).get(`/api/v1/encounters?patient_id=${patientId}${query}`).set(bearer(token)).set('Accept-Language', language);
    expect(res.status).toBe(200);
    return res.body.data.items as Row[];
  };
  const byId = (rows: Row[], id: string) => rows.find((r) => r.id === id);
  const visit = (number: string, provider_id: string, over: Record<string, unknown> = {}) =>
    prisma.encounter
      .create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, provider_id, created_by: ctx.userId, encounter_number: number, encounter_date: new Date(), status: 'in_progress', ...over,
        },
      })
      .then((e) => e.id);
  const finding = (encounter_id: string, over: Record<string, unknown> = {}) =>
    prisma.diagnosis.create({ data: { encounter_id, patient_id: patientId, kind: 'diagnosis', name: 'Caries', ...over } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    adminToken = (await createUserWithRoles(app, ctx, ['admin'])).token;
    doctor1 = await createUserWithRoles(app, ctx, ['doctor']);
    doctor2 = await createUserWithRoles(app, ctx, ['doctor']);
    assistantToken = (await createUserWithRoles(app, ctx, ['assistant'])).token;
    patientId = (await seedBranchCalendar(ctx)).patient.id;
    visitA = await visit('ENC-LS-A', doctor1.userId, { clinical_notes: LONG, examination_notes: 'Percussion positive on 46.' });
    await finding(visitA, { name: 'Deep caries', name_ar: 'تسوس عميق' });
    await finding(visitA, { name: 'Pulpitis', name_ar: null });
    await finding(visitA, { name: 'Removed by mistake', name_ar: 'محذوف', deleted_at: new Date() });
    await finding(visitA, { kind: 'symptom', name: 'Toothache', name_ar: 'ألم' });
    visitB = await visit('ENC-LS-B', doctor2.userId, { clinical_notes: 'Routine check, nothing to add.' });
    visitC = await visit('ENC-LS-C', doctor1.userId, { status: 'completed', clinical_notes: null, examination_notes: 'Exam only.' });
    visitD = await visit('ENC-LS-D', doctor1.userId, { status: 'completed' });
  });

  describe('without the flag', () => {
    it.each([['the owner'], ['an admin'], ['the visit\'s doctor'], ['another doctor'], ['an assistant']])('%s gets rows with neither notes field and no summary', async (who) => {
      const token = { 'the owner': ownerToken, 'an admin': adminToken, 'the visit\'s doctor': doctor1.token, 'another doctor': doctor2.token, 'an assistant': assistantToken }[who]!;
      const rows = await list(token);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row).not.toHaveProperty('clinical_notes');
        expect(row).not.toHaveProperty('examination_notes');
        expect(row).not.toHaveProperty('summary');
        expect(row).toHaveProperty('counts');
      }
    });

    it('still carries the rest of the row (patient, provider, counts)', async () => {
      const row = byId(await list(ownerToken), visitA)!;
      expect(row).toMatchObject({ id: visitA, status: 'in_progress', counts: { diagnoses: 3, procedures: 0 } });
      expect(row.patient).toBeDefined();
      expect(row.provider).toBeDefined();
    });

    it('marks every history row available to a reader even before a recommendation document exists', async () => {
      const rows = await list(ownerToken);
      expect(rows).toHaveLength(4);
      expect(rows.map((row) => row.rest_available)).toEqual([true, true, true, true]);
    });
  });

  describe('with summary=true', () => {
    it('gives the Owner and an Admin the excerpt of every visit: the clinical notes, else the examination notes, else none', async () => {
      for (const token of [ownerToken, adminToken]) {
        const rows = await list(token, '&summary=true');
        expect(byId(rows, visitB)!.summary!.excerpt).toBe('Routine check, nothing to add.');
        expect(byId(rows, visitC)!.summary!.excerpt).toBe('Exam only.');
        expect(byId(rows, visitD)!.summary).toEqual({ excerpt: null, diagnoses: [] });
        for (const row of rows) {
          expect(row).not.toHaveProperty('clinical_notes');
          expect(row).not.toHaveProperty('examination_notes');
        }
      }
    });

    it('cuts the excerpt on the server, folds the white space and marks the cut', async () => {
      const excerpt = byId(await list(ownerToken, '&summary=true'), visitA)!.summary!.excerpt!;
      expect(excerpt).toMatch(/^Pain on the lower right side for three days\. The patient describes/);
      expect(excerpt).not.toMatch(/\s{2,}|\n/);
      expect(excerpt.endsWith('…')).toBe(true);
      expect(Array.from(excerpt).length).toBeLessThanOrEqual(SUMMARY_EXCERPT_LENGTH + 1);
      expect(excerpt).not.toContain('END');
    });

    it('names the live diagnoses (not symptoms, not removed ones) in the reader\'s language, falling back to the name as entered', async () => {
      expect(byId(await list(ownerToken, '&summary=true', 'en'), visitA)!.summary!.diagnoses).toEqual(['Deep caries', 'Pulpitis']);
      expect(byId(await list(ownerToken, '&summary=true', 'ar'), visitA)!.summary!.diagnoses).toEqual(['تسوس عميق', 'Pulpitis']);
    });

    it('gives a doctor the excerpt of their own visits, and lists nobody else\'s', async () => {
      const mine = await list(doctor1.token, '&summary=true');
      expect(mine.map((r) => r.id).sort()).toEqual([visitA, visitC, visitD].sort());
      expect(byId(mine, visitA)!.summary!.excerpt).toMatch(/^Pain on the lower right side/);
      expect(byId(mine, visitC)!.summary!.excerpt).toBe('Exam only.');
      const theirs = await list(doctor2.token, '&summary=true');
      expect(theirs.map((r) => r.id)).toEqual([visitB]);
      expect(theirs[0].summary!.excerpt).toBe('Routine check, nothing to add.');
    });

    it('gives an assistant on a widened open visit the diagnosis names but no excerpt, and no raw notes', async () => {
      const rows = await list(assistantToken, '&summary=true');
      expect(rows.map((r) => r.id).sort()).toEqual([visitA, visitB].sort()); // the branch's in-progress visits (rule 14)
      for (const row of rows) {
        expect(row.summary!.excerpt).toBeNull();
        expect(row).not.toHaveProperty('clinical_notes');
        expect(row).not.toHaveProperty('examination_notes');
      }
      expect(byId(rows, visitA)!.summary!.diagnoses).toEqual(['Deep caries', 'Pulpitis']);
    });

    it('gives a support session the names alone, even over an Owner\'s visits', async () => {
      const actor = { id: ctx.userId, organization_id: ctx.organizationId, branch_id: ctx.branchId };
      const out = await asOrg(ctx.organizationId, () =>
        encounterService.listEncounters({ patient_id: patientId, summary: true }, actor, 'all', false, { language: 'en', supportSession: true })
      );
      const a = out.items.find((i) => i.id === visitA)!;
      expect(a.summary).toEqual({ excerpt: null, diagnoses: ['Deep caries', 'Pulpitis'] });
      expect(out.items.every((i) => !('clinical_notes' in i) && !('examination_notes' in i))).toBe(true);
    });

    it('refuses a value that is not a boolean', async () => {
      const res = await request(app).get('/api/v1/encounters?summary=maybe').set(bearer(ownerToken));
      expect(res.status).toBe(400);
    });
  });

  it('leaves the visit\'s own detail as it was: both notes, to anyone who can read the visit', async () => {
    const detail = await request(app).get(`/api/v1/encounters/${visitA}`).set(bearer(ownerToken));
    expect(detail.status).toBe(200);
    expect(detail.body.data).toMatchObject({ clinical_notes: LONG, examination_notes: 'Percussion positive on 46.' });
  });
});

describe('excerptOf', () => {
  it('prefers the clinical notes, else the examination notes, else nothing', () => {
    expect(excerptOf('clinical', 'exam')).toBe('clinical');
    expect(excerptOf('  ', 'exam')).toBe('exam');
    expect(excerptOf(null, 'exam')).toBe('exam');
    expect(excerptOf(null, null)).toBeNull();
    expect(excerptOf('  \n ', undefined)).toBeNull();
  });
  it('cuts at the length by characters, not code units, and adds one ellipsis', () => {
    const arabic = 'ألم'.repeat(100);
    const cut = excerptOf(arabic, null)!;
    expect(Array.from(cut)).toHaveLength(SUMMARY_EXCERPT_LENGTH + 1);
    expect(excerptOf('x'.repeat(SUMMARY_EXCERPT_LENGTH), null)).toBe('x'.repeat(SUMMARY_EXCERPT_LENGTH));
  });
});

// Last, and outside every block: they share one client (#620).
afterAll(disconnectDb);
