import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { expectNoAudit, startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedOrganization } from '../../src/modules/clinical-catalog/clinical-catalog.service';
import { FINDING_RULES, findingRulesFor, type FindingRuleCondition } from '../../src/shared/finding-rules';

type Suggestion = { rule_key: string; tooth_number: number; catalog_item: { id: string; code: string; name: string; name_ar: string; kind: string } };

/** Data-model A.4 as published: every rule key with its ICD-10-CM code. */
const TABLE_A4: Record<string, string> = {
  caries_enamel_pit: 'K02.51',
  caries_enamel_smooth: 'K02.61',
  caries_dentin_pit: 'K02.52',
  caries_dentin_smooth: 'K02.62',
  root_caries: 'K02.7',
  pulpitis_reversible: 'K04.01',
  pulpitis_irreversible: 'K04.02',
  pulp_necrosis: 'K04.1',
  apical_symptomatic: 'K04.4',
  apical_asymptomatic: 'K04.5',
  radicular_cyst: 'K04.8',
  abscess_acute: 'K04.7',
  abscess_chronic: 'K04.6',
  attrition: 'K03.0',
  abrasion: 'K03.1',
  erosion: 'K03.2',
  resorption: 'K03.3',
  calculus: 'K03.6',
  retained_root: 'K08.3',
};

const caries = (surface_details: Record<string, { icdas?: number; radiographic_depth?: string }>): FindingRuleCondition => ({ condition: 'caries', surface_details });

/** Reference cases (MVP v1.16 §10 rule 21): a condition on a present tooth → the `rule:code` pairs it suggests, in table order. */
const REFERENCE: [string, FindingRuleCondition, string[]][] = [
  ['enamel caries on the occlusal surface by ICDAS 1', caries({ O: { icdas: 1 } }), ['caries_enamel_pit:K02.51']],
  ['enamel caries on the occlusal surface by ICDAS 2', caries({ O: { icdas: 2 } }), ['caries_enamel_pit:K02.51']],
  ['enamel caries on the occlusal surface by depth E1', caries({ O: { radiographic_depth: 'E1' } }), ['caries_enamel_pit:K02.51']],
  ['enamel caries on the occlusal surface by depth E2', caries({ O: { radiographic_depth: 'E2' } }), ['caries_enamel_pit:K02.51']],
  ['enamel caries on a mesial surface', caries({ M: { icdas: 2 } }), ['caries_enamel_smooth:K02.61']],
  ['enamel caries on a distal surface by depth', caries({ D: { radiographic_depth: 'E1' } }), ['caries_enamel_smooth:K02.61']],
  ['enamel caries on a buccal surface', caries({ B: { icdas: 1 } }), ['caries_enamel_smooth:K02.61']],
  ['enamel caries on a lingual surface', caries({ L: { icdas: 2 } }), ['caries_enamel_smooth:K02.61']],
  ['enamel caries on an incisal edge', caries({ I: { icdas: 2 } }), ['caries_enamel_smooth:K02.61']],
  ['dentine caries on the occlusal surface by ICDAS 3', caries({ O: { icdas: 3 } }), ['caries_dentin_pit:K02.52']],
  ['dentine caries on the occlusal surface by ICDAS 6', caries({ O: { icdas: 6 } }), ['caries_dentin_pit:K02.52']],
  ['dentine caries on the occlusal surface by depth D1', caries({ O: { radiographic_depth: 'D1' } }), ['caries_dentin_pit:K02.52']],
  ['dentine wins over enamel on one surface (ICDAS 2, D2)', caries({ O: { icdas: 2, radiographic_depth: 'D2' } }), ['caries_dentin_pit:K02.52']],
  ['dentine caries on a mesial surface by ICDAS 5', caries({ M: { icdas: 5 } }), ['caries_dentin_smooth:K02.62']],
  ['dentine caries on a lingual surface by depth D3', caries({ L: { radiographic_depth: 'D3' } }), ['caries_dentin_smooth:K02.62']],
  ['the deepest smooth surface decides (M enamel, D dentine)', caries({ M: { icdas: 1 }, D: { icdas: 4 } }), ['caries_dentin_smooth:K02.62']],
  ['pit and smooth surfaces each give their own', caries({ O: { icdas: 2 }, M: { icdas: 4 } }), ['caries_enamel_pit:K02.51', 'caries_dentin_smooth:K02.62']],
  ['caries without ICDAS or depth: unknown depth, nothing', { condition: 'caries' }, []],
  ['caries with ICDAS 0 only (sound): nothing', caries({ O: { icdas: 0 } }), []],
  ['root caries, any detail', { condition: 'root_caries', detail: 'active' }, ['root_caries:K02.7']],
  ['root caries without detail', { condition: 'root_caries' }, ['root_caries:K02.7']],
  ['reversible pulpitis', { condition: 'pulpitis', detail: 'reversible' }, ['pulpitis_reversible:K04.01']],
  ['irreversible pulpitis', { condition: 'pulpitis', detail: 'irreversible' }, ['pulpitis_irreversible:K04.02']],
  ['pulpitis without detail: no code', { condition: 'pulpitis' }, []],
  ['pulp necrosis', { condition: 'pulp_necrosis' }, ['pulp_necrosis:K04.1']],
  ['symptomatic apical periodontitis', { condition: 'periapical_lesion', detail: 'symptomatic_apical_periodontitis' }, ['apical_symptomatic:K04.4']],
  ['asymptomatic apical periodontitis', { condition: 'periapical_lesion', detail: 'asymptomatic_apical_periodontitis' }, ['apical_asymptomatic:K04.5']],
  ['radicular cyst by lesion type', { condition: 'periapical_lesion', lesion_type: 'cyst' }, ['radicular_cyst:K04.8']],
  ['a symptomatic lesion that is a cyst gives both', { condition: 'periapical_lesion', detail: 'symptomatic_apical_periodontitis', lesion_type: 'cyst' }, ['apical_symptomatic:K04.4', 'radicular_cyst:K04.8']],
  ['condensing osteitis: no code in the table', { condition: 'periapical_lesion', detail: 'condensing_osteitis' }, []],
  ['a granuloma without detail: nothing', { condition: 'periapical_lesion', lesion_type: 'granuloma' }, []],
  ['acute apical abscess', { condition: 'abscess', detail: 'acute_apical' }, ['abscess_acute:K04.7']],
  ['chronic apical abscess', { condition: 'abscess', detail: 'chronic_apical' }, ['abscess_chronic:K04.6']],
  ['abscess without detail: nothing', { condition: 'abscess' }, []],
  ['attrition', { condition: 'attrition' }, ['attrition:K03.0']],
  ['abrasion', { condition: 'abrasion' }, ['abrasion:K03.1']],
  ['erosion', { condition: 'erosion' }, ['erosion:K03.2']],
  ['resorption, any detail', { condition: 'resorption', detail: 'internal' }, ['resorption:K03.3']],
  ['calculus', { condition: 'calculus' }, ['calculus:K03.6']],
  ['retained root', { condition: 'retained_root' }, ['retained_root:K08.3']],
  ['peri-implant mucositis: no suggestion', { condition: 'peri_implant_mucositis' }, []],
  ['peri-implantitis: no suggestion', { condition: 'peri_implantitis' }, []],
  ['fracture: no code', { condition: 'fracture' }, []],
  ['periodontitis: no code', { condition: 'periodontitis' }, []],
  ['discoloration: no code', { condition: 'discoloration', detail: 'fluorosis' }, []],
  ['other: no code', { condition: 'other' }, []],
];

const pairsOf = (c: FindingRuleCondition, status = 'present') => findingRulesFor(c, { status }).map((r) => `${r.key}:${r.code}`).sort();

/**
 * 021 US8 (FR-055, MVP v1.16 §9 rule 22, §10 rule 21, research R12, data-model A.4): the chart's conditions suggest coded
 * findings for the teeth a visit touched; the clinician adds them through the ordinary finding endpoint or dismisses them
 * for that visit. Nothing is created without the clinician.
 */
describe('dental depth: chart-derived finding suggestions', () => {
  describe('the published rule table (data-model A.4)', () => {
    it('holds exactly the rows of A.4, each a diagnosis', () => {
      expect(Object.fromEntries(FINDING_RULES.map((r) => [r.key, r.code]))).toEqual(TABLE_A4);
      expect(new Set(FINDING_RULES.map((r) => r.kind))).toEqual(new Set(['diagnosis']));
    });

    it.each(REFERENCE)('%s', (_name, condition, expected) => {
      expect(pairsOf(condition)).toEqual([...expected].sort());
    });

    it('suggests nothing on a missing tooth (partial-loss codes need class and cause — the clinician chooses them)', () => {
      expect(pairsOf(caries({ O: { icdas: 5 } }), 'missing')).toEqual([]);
      expect(pairsOf({ condition: 'retained_root' }, 'missing')).toEqual([]);
      expect(pairsOf({ condition: 'calculus' }, 'implant')).toEqual(['calculus:K03.6']);
    });
  });

  describe('GET /encounters/:id/finding-suggestions and POST …/dismiss', () => {
    let ctx: SeededContext;
    let ownerToken: string;
    let doctor: { id: string; token: string };
    let otherDoctor: { id: string; token: string };
    let assistant: { userId: string; token: string };
    let receptionist: { userId: string; token: string };
    let patientId: string;
    let encounterId: string;
    let chartId: string;

    const tooth = (n: number) => prisma.toothRecord.findUniqueOrThrow({ where: { dental_chart_id_tooth_number: { dental_chart_id: chartId, tooth_number: n } } });
    const addCondition = async (n: number, body: Record<string, unknown>) => {
      const res = await request(app).post(`/api/v1/teeth/${(await tooth(n)).id}/conditions`).set(bearer(doctor.token)).send({ severity: 'moderate', ...body });
      expect(res.status).toBe(201);
      return res.body.data as { id: string };
    };
    const suggestions = async (token = doctor.token, id = encounterId) => request(app).get(`/api/v1/encounters/${id}/finding-suggestions`).set(bearer(token));
    const listed = async (token?: string): Promise<string[]> => {
      const res = await suggestions(token);
      expect(res.status).toBe(200);
      return (res.body.data as Suggestion[]).map((s) => `${s.rule_key}@${s.tooth_number}`).sort();
    };
    const dismiss = (body: Record<string, unknown>, token = doctor.token, id = encounterId) =>
      request(app).post(`/api/v1/encounters/${id}/finding-suggestions/dismiss`).set(bearer(token)).send(body);

    beforeAll(async () => {
      await resetDb();
      await startAudit();
      ctx = await seedOrgBranchAdmin();
      ownerToken = await loginAs(app);
      await seedOrganization(ctx.organizationId);
      patientId = (await seedBranchCalendar(ctx)).patient.id;
      doctor = await seedProvider(app, ctx, { schedule: false });
      otherDoctor = await seedProvider(app, ctx, { schedule: false });
      assistant = await createUserWithRoles(app, ctx, ['assistant']);
      receptionist = await createUserWithRoles(app, ctx, ['receptionist']);

      // The visit opens the patient's chart (research R2 hook).
      const created = await request(app).post('/api/v1/encounters').set(bearer(doctor.token)).send({ patient_id: patientId, chief_complaint: 'Pain' });
      expect(created.status).toBe(201);
      encounterId = created.body.data.id;
      chartId = (await prisma.dentalChart.findUniqueOrThrow({ where: { patient_id: patientId } })).id;

      // Linked to the visit: dentine caries on O and enamel caries on M of tooth 3; irreversible pulpitis on 14; a symptomatic
      // radicular cyst on 30; caries of unknown depth on 19; dentine caries on 1, which is then extracted (missing).
      await addCondition(3, { condition: 'caries', surfaces: ['O', 'M'], surface_details: { O: { icdas: 5 }, M: { icdas: 2 } }, encounter_id: encounterId });
      await addCondition(14, { condition: 'pulpitis', detail: 'irreversible', encounter_id: encounterId });
      await addCondition(30, { condition: 'periapical_lesion', detail: 'symptomatic_apical_periodontitis', lesion_type: 'cyst', encounter_id: encounterId });
      await addCondition(19, { condition: 'caries', surfaces: ['O'], encounter_id: encounterId });
      await addCondition(1, { condition: 'caries', surfaces: ['O'], surface_details: { O: { icdas: 6 } }, encounter_id: encounterId });
      expect((await request(app).put(`/api/v1/teeth/${(await tooth(1)).id}`).set(bearer(doctor.token)).send({ status: 'missing' })).status).toBe(200);
      // Not linked to the visit and no work on it in this visit: calculus on 8 (yet).
      await addCondition(8, { condition: 'calculus' });
    });
    afterAll(disconnectDb);

    it('lists a coded suggestion per rule and tooth the visit touched, with the active catalogue entry', async () => {
      const res = await suggestions();
      expect(res.status).toBe(200);
      const rows = res.body.data as Suggestion[];
      expect(rows.map((s) => `${s.rule_key}@${s.tooth_number}`).sort()).toEqual(
        ['apical_symptomatic@30', 'caries_dentin_pit@3', 'caries_enamel_smooth@3', 'pulpitis_irreversible@14', 'radicular_cyst@30'].sort()
      );
      const pulpitis = rows.find((s) => s.rule_key === 'pulpitis_irreversible')!;
      const entry = await prisma.clinicalCatalogItem.findFirstOrThrow({ where: { organization_id: ctx.organizationId, code_system: 'icd10_cm', code: 'K04.02' } });
      expect(pulpitis).toEqual({
        rule_key: 'pulpitis_irreversible',
        tooth_number: 14,
        catalog_item: { id: entry.id, code: 'K04.02', name: entry.name, name_ar: entry.name_ar, kind: 'diagnosis' },
      });
    });

    it('creates nothing by itself (no finding is recorded by listing)', async () => {
      expect(await prisma.diagnosis.count({ where: { encounter_id: encounterId } })).toBe(0);
    });

    it('adds the teeth of the visit’s work: a procedure on tooth 8 brings its calculus in', async () => {
      expect(await listed()).not.toContain('calculus@8');
      const procedure = await request(app)
        .post(`/api/v1/encounters/${encounterId}/procedures`)
        .set(bearer(doctor.token))
        .send({ name: 'Scaling', unit_price: 100, tooth_number: 8, dental: { kind: 'scaling' } });
      expect(procedure.status).toBe(201);
      expect(await listed()).toContain('calculus@8');
    });

    it('leaves out a suggestion whose catalogue entry is inactive', async () => {
      const cyst = await prisma.clinicalCatalogItem.findFirstOrThrow({ where: { organization_id: ctx.organizationId, code: 'K04.8' } });
      await prisma.clinicalCatalogItem.update({ where: { id: cyst.id }, data: { is_active: false } });
      expect(await listed()).not.toContain('radicular_cyst@30');
      await prisma.clinicalCatalogItem.update({ where: { id: cyst.id }, data: { is_active: true } });
      expect(await listed()).toContain('radicular_cyst@30');
    });

    it('leaves out a suggestion once the visit has a finding with the same code on that tooth (accepting it)', async () => {
      const entry = await prisma.clinicalCatalogItem.findFirstOrThrow({ where: { organization_id: ctx.organizationId, code: 'K04.02' } });
      // The same code on another tooth does not count.
      const elsewhere = await request(app).post(`/api/v1/encounters/${encounterId}/diagnoses`).set(bearer(doctor.token)).send({ kind: 'diagnosis', catalog_item_id: entry.id, tooth_numbers: [15] });
      expect(elsewhere.status).toBe(201);
      expect(await listed()).toContain('pulpitis_irreversible@14');

      const accepted = await request(app).post(`/api/v1/encounters/${encounterId}/diagnoses`).set(bearer(doctor.token)).send({ kind: 'diagnosis', catalog_item_id: entry.id, tooth_numbers: [14] });
      expect(accepted.status).toBe(201);
      expect(accepted.body.data).toMatchObject({ code: 'K04.02', tooth_numbers: [14], catalog_item_id: entry.id });
      expect(await listed()).not.toContain('pulpitis_irreversible@14');

      // Removed again, it comes back.
      expect((await request(app).delete(`/api/v1/diagnoses/${accepted.body.data.id}`).set(bearer(doctor.token))).status).toBe(200);
      expect(await listed()).toContain('pulpitis_irreversible@14');
    });

    it('dismisses one for this visit: 201, audited, and it stays dismissed', async () => {
      const res = await dismiss({ rule_key: 'caries_enamel_smooth', tooth_number: 3 });
      expect(res.status).toBe(201);
      expect(res.body.message).toBe(msg('encounter.suggestion_dismissed'));
      expect(res.body.data).toMatchObject({ encounter_id: encounterId, rule_key: 'caries_enamel_smooth', tooth_number: 3, dismissed_by: doctor.id });
      expect(await listed()).not.toContain('caries_enamel_smooth@3');
      expect(await listed()).toContain('caries_dentin_pit@3');

      const entry = await waitForAudit({ entity_type: 'finding_suggestion_dismissal', entity_id: res.body.data.id, action: 'create' });
      expect(entry.user_id).toBe(doctor.id);
    });

    it('is idempotent: dismissing it again answers 200 with the same record and records nothing new', async () => {
      const first = await prisma.findingSuggestionDismissal.findFirstOrThrow({ where: { encounter_id: encounterId, rule_key: 'caries_enamel_smooth', tooth_number: 3 } });
      const again = await dismiss({ rule_key: 'caries_enamel_smooth', tooth_number: 3 });
      expect(again.status).toBe(200);
      expect(again.body.data.id).toBe(first.id);
      expect(await prisma.findingSuggestionDismissal.count({ where: { encounter_id: encounterId } })).toBe(1);
      // After a moment to settle, still the one entry of the first dismissal.
      expect(await expectNoAudit({ entity_type: 'finding_suggestion_dismissal', entity_id: first.id })).toBe(1);
    });

    it('refuses an unknown rule or a tooth that is not a tooth (400)', async () => {
      expect((await dismiss({ rule_key: 'caries_somewhere', tooth_number: 3 })).status).toBe(400);
      expect((await dismiss({ rule_key: 'calculus', tooth_number: 33 })).status).toBe(400);
      expect((await dismiss({ rule_key: 'calculus' })).status).toBe(400);
    });

    it('needs the grant that writes the finding kind: an assistant reads them but may not dismiss a diagnosis (403)', async () => {
      expect((await suggestions(assistant.token)).status).toBe(200);
      const res = await dismiss({ rule_key: 'calculus', tooth_number: 8 }, assistant.token);
      expect(res.status).toBe(403);
      expect(res.body.message).toBe(msg('errors.finding_kind_forbidden'));
      expect(await prisma.findingSuggestionDismissal.count({ where: { rule_key: 'calculus' } })).toBe(0);
    });

    it('is refused without Encounters Read (a receptionist) and hides another doctor’s visit (404)', async () => {
      expect((await suggestions(receptionist.token)).status).toBe(403);
      expect((await dismiss({ rule_key: 'calculus', tooth_number: 8 }, receptionist.token)).status).toBe(403);
      expect((await suggestions(otherDoctor.token)).status).toBe(404);
      expect((await dismiss({ rule_key: 'calculus', tooth_number: 8 }, otherDoctor.token)).status).toBe(404);
      expect((await suggestions(ownerToken)).status).toBe(200);
    });

    it('is empty for a completed visit, where nothing can be dismissed any more (409)', async () => {
      expect((await request(app).post(`/api/v1/encounters/${encounterId}/complete`).set(bearer(doctor.token))).status).toBe(200);
      const res = await suggestions();
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
      expect((await dismiss({ rule_key: 'calculus', tooth_number: 8 })).status).toBe(409);
    });
  });
});
