import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { createClinic } from '../setup/identity';
import * as specialtyService from '../../src/modules/specialty/specialty.service';
import { DENTAL_DRUG_SEED } from '../../src/modules/drug-catalog/drug-catalog.seed';
import { DENTAL_SPECIALTY_SLUGS } from '../../src/modules/drug-catalog/drug-catalog.constants';
import { SAFETY_CLASSES } from '../../src/shared/prescription-safety';
import { quantityFor } from '../../src/shared/dose';
import { ensureDermatologyRow } from '../derm/fixtures';

/**
 * 053 (MVP v1.51 §28 RX12–RX13): the dental starter list — about thirty generics, none controlled, inserted once for a clinic
 * holding Dentistry or any dental sub-specialty (insert-only by seed key, the clinic's edits kept), none for a dermatology-only
 * clinic; boot seeding is idempotent.
 */
describe('the dental starter drug list', () => {
  let ctx: SeededContext;
  const seeded = (organization_id: string) => prisma.drugCatalogItem.count({ where: { organization_id, seed_key: { startsWith: 'dental:' } } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('is a reviewed-draft list of about thirty valid entries, none controlled', () => {
    expect(DENTAL_DRUG_SEED.length).toBeGreaterThanOrEqual(28);
    expect(DENTAL_DRUG_SEED.length).toBeLessThanOrEqual(32);
    expect(new Set(DENTAL_DRUG_SEED.map((d) => d.seed_key)).size).toBe(DENTAL_DRUG_SEED.length);
    for (const drug of DENTAL_DRUG_SEED) {
      expect(drug.seed_key.startsWith('dental:')).toBe(true);
      expect(drug.safety_classes.every((c) => (SAFETY_CLASSES as readonly string[]).includes(c))).toBe(true);
      expect(drug.default_duration_days).toBeGreaterThanOrEqual(1);
      expect(drug.default_duration_days).toBeLessThanOrEqual(90);
      expect(drug.generic_name_ar).toMatch(/[؀-ۿ]/);
      expect(drug.default_instructions_ar).toMatch(/[؀-ۿ]/);
      // Every default regimen gives a quantity to dispense.
      expect(quantityFor({ dose: drug.default_dose, dose_unit: drug.dose_unit, frequency: drug.default_frequency, duration_days: drug.default_duration_days, form: drug.form })).not.toBeNull();
    }
    // The brief's list: penicillins, a macrolide, clindamycin, metronidazole, NSAIDs, paracetamol, chlorhexidine.
    const names = DENTAL_DRUG_SEED.map((d) => d.generic_name);
    for (const name of ['Amoxicillin', 'Phenoxymethylpenicillin', 'Clindamycin', 'Metronidazole', 'Azithromycin', 'Ibuprofen', 'Paracetamol', 'Miconazole oral gel']) expect(names).toContain(name);
  });

  it('seeds a dental clinic once, as system rows — a second run adds nothing and keeps the clinic\'s edits', async () => {
    await specialtyService.seedHeldSpecialties(ctx.organizationId);
    expect(await seeded(ctx.organizationId)).toBe(DENTAL_DRUG_SEED.length);
    const rows = await prisma.drugCatalogItem.findMany({ where: { organization_id: ctx.organizationId } });
    expect(rows.every((r) => r.is_system && r.is_active && !r.controlled && r.search_text.length > 0)).toBe(true);

    const amoxicillin = rows.find((r) => r.seed_key === 'dental:amoxicillin-500-capsule')!;
    await prisma.drugCatalogItem.update({ where: { id: amoxicillin.id }, data: { default_duration_days: 7, is_active: false } });
    await specialtyService.seedHeldSpecialties(ctx.organizationId);
    expect(await seeded(ctx.organizationId)).toBe(DENTAL_DRUG_SEED.length);
    expect(await prisma.drugCatalogItem.findUniqueOrThrow({ where: { id: amoxicillin.id } })).toMatchObject({ default_duration_days: 7, is_active: false });
  });

  it('seeds a clinic holding only a dental sub-specialty, once even with several dental specialties', async () => {
    const other = await createClinic('Sub Specialty Clinic');
    await prisma.organizationSpecialty.deleteMany({ where: { organization_id: other.organizationId } });
    for (const slug of ['general-dentistry', 'periodontics']) {
      const specialty = await prisma.specialty.upsert({ where: { slug }, create: { slug, name: slug, name_ar: slug, status: 'available', module_keys: [] }, update: {} });
      await prisma.organizationSpecialty.create({ data: { organization_id: other.organizationId, specialty_id: specialty.id, is_primary: slug === 'general-dentistry' } });
    }
    await specialtyService.seedHeldSpecialties(other.organizationId);
    expect(await seeded(other.organizationId)).toBe(DENTAL_DRUG_SEED.length);
    expect(DENTAL_SPECIALTY_SLUGS).toEqual(expect.arrayContaining(['dentistry', 'general-dentistry', 'periodontics', 'pediatric-dentistry', 'oral-surgery']));
  });

  it('gives a dermatology-only clinic no drug list', async () => {
    const derm = await createClinic('Skin Only Clinic');
    await prisma.organizationSpecialty.deleteMany({ where: { organization_id: derm.organizationId } });
    const dermatology = await ensureDermatologyRow();
    await prisma.organizationSpecialty.create({ data: { organization_id: derm.organizationId, specialty_id: dermatology.id, is_primary: true } });
    await specialtyService.seedHeldSpecialties(derm.organizationId);
    expect(await seeded(derm.organizationId)).toBe(0);
  });
});
