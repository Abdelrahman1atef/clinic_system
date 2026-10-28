import { registerSpecialtySeeder } from '../../shared/specialty-seeders';
import { DENTAL_SPECIALTY_SLUGS } from '../drug-catalog/drug-catalog.constants';
import { seedEntries, type SetSeed } from './prescription-set.service';

/**
 * 053 phase 1b (MVP v1.51 §28 RX18): six clinic-wide starter sets of a dental clinic, inserted once with the dental drug list
 * (the same specialty-seeder seam, insert-only by `seed_key` — a set the clinic edits, switches off or deletes is never touched
 * again). Each line names a drug of `drug-catalog.seed.ts` by its seed key and keeps that entry's usual dose unless it says
 * otherwise; a child's line carries its mg/kg (RX14: recomputed from the intake weight when the set is used).
 *
 * Built from the SDCEP *Drug Prescribing for Dentistry* guidance and the CGDent antimicrobial synopsis (antibiotics only as an
 * adjunct to drainage) — **a draft for review by a named clinician** before release (owner item, `docs/todo-later.md` *053*).
 * The diagnosis codes are ICD-10-CM codes of the clinic's findings catalogue; a set without codes is offered after the matching
 * ones (pericoronitis is left without codes until the reviewer names them).
 */

const drug = (slug: string) => ({ drug_seed_key: `dental:${slug}` });

export const DENTAL_SET_SEED: readonly SetSeed[] = Object.freeze([
  {
    seed_key: 'dental:after-extraction',
    name: 'After extraction',
    name_ar: 'بعد الخلع',
    diagnosis_codes: [],
    position: 10,
    items: [drug('ibuprofen-400-tablet'), drug('paracetamol-500-tablet'), drug('chlorhexidine-012-mouthwash')],
  },
  {
    seed_key: 'dental:abscess',
    name: 'Dental abscess',
    name_ar: 'خراج سني',
    diagnosis_codes: ['K04.6', 'K04.7', 'K05.5'],
    position: 20,
    items: [drug('amoxicillin-500-capsule'), drug('ibuprofen-400-tablet')],
  },
  {
    seed_key: 'dental:abscess-penicillin-allergy',
    name: 'Dental abscess — penicillin allergy',
    name_ar: 'خراج سني — حساسية البنسلين',
    diagnosis_codes: ['K04.6', 'K04.7', 'K05.5'],
    position: 30,
    items: [drug('metronidazole-400-tablet'), drug('paracetamol-500-tablet')],
  },
  {
    seed_key: 'dental:pericoronitis',
    name: 'Pericoronitis',
    name_ar: 'التهاب حول التاج',
    diagnosis_codes: [],
    position: 40,
    items: [drug('metronidazole-400-tablet'), drug('chlorhexidine-02-mouthwash'), drug('ibuprofen-400-tablet')],
  },
  {
    seed_key: 'dental:dry-socket',
    name: 'Dry socket',
    name_ar: 'التهاب السنخ الجاف',
    diagnosis_codes: ['K10.3'],
    position: 50,
    items: [drug('ibuprofen-400-tablet'), drug('paracetamol-500-tablet'), drug('chlorhexidine-012-mouthwash')],
  },
  {
    seed_key: 'dental:child-after-extraction',
    name: 'Child — after extraction',
    name_ar: 'طفل — بعد الخلع',
    diagnosis_codes: [],
    position: 60,
    items: [
      { ...drug('paracetamol-120-5-suspension'), mg_per_kg: 15 },
      { ...drug('ibuprofen-100-5-suspension'), mg_per_kg: 10 },
    ],
  },
]);

/** RX18: the dental starter sets for one organisation (insert-only, as that organisation). */
export const seedDentalSets = async (organizationId: string): Promise<void> => {
  await seedEntries(organizationId, DENTAL_SET_SEED);
};

// One seeder for every dental slug — it runs once per organisation however many of them it holds (the drug list's seeder runs
// beside it; the order does not matter — lines name their drugs by seed key, resolved when the set is used).
for (const slug of DENTAL_SPECIALTY_SLUGS) registerSpecialtySeeder(slug, seedDentalSets);
