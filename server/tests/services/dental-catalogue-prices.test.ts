import {
  DENTAL_CATALOGUE,
  DENTAL_CATEGORIES,
  EGP_STARTING_PRICES,
  catalogueEntriesWithoutPreparedPrice,
  dentalPreparedPrice,
  preparedPricesWithoutCatalogueEntry,
} from '../../src/modules/service/dental-catalogue.seed';

/**
 * Owner instruction 2026-12-24: the dental catalogue ships prepared Egyptian starting prices, to be reviewed and adjusted
 * later. These cases hold the properties that make such a list reviewable rather than merely present: every entry has a
 * price, no price belongs to an entry that no longer exists, and the numbers keep the relations a dentist would expect,
 * so a transposed digit fails here instead of reaching a patient's bill.
 *
 * They read the seed data only - no database, no clinic - because the question is what the catalogue says, not what a
 * seeder did with it.
 */
describe('dental catalogue: prepared EGP starting prices', () => {
  it('has a price for every entry, and no price for an entry that is not there', () => {
    expect(catalogueEntriesWithoutPreparedPrice()).toEqual([]);
    expect(preparedPricesWithoutCatalogueEntry()).toEqual([]);
  });

  it('prices every entry as a whole number of pounds, never zero and never a fraction', () => {
    const bad = DENTAL_CATALOGUE.map((entry) => ({ name: entry.name, price: EGP_STARTING_PRICES[entry.name] }))
      .filter(({ price }) => !Number.isInteger(price) || price <= 0);
    expect(bad).toEqual([]);
  });

  it('reads the price through the catalogue entry, and refuses an entry it does not have', () => {
    const examination = DENTAL_CATALOGUE.find((entry) => entry.code === 'DENT-1');
    expect(examination).toBeDefined();
    expect(dentalPreparedPrice(examination!)).toBe(EGP_STARTING_PRICES['Initial / Periodic Examination']);
    expect(() => dentalPreparedPrice({ ...examination!, name: 'A service nobody priced' })).toThrow(/no prepared EGP price/);
  });

  // The anchors, as recorded in the table's own comment: the midpoints of the Mansoura market ranges imdent publishes for
  // Delta clinics, and the Cairo per-item list for the services those ranges do not name. If one of these moves, the
  // comment above it has to move with it.
  it('keeps the anchored prices the market ranges were read from', () => {
    expect(EGP_STARTING_PRICES['Initial / Periodic Examination']).toBe(260); // 200-320
    expect(EGP_STARTING_PRICES['Composite Filling — Anterior']).toBe(820); // 640-1000
    expect(EGP_STARTING_PRICES['Zirconia Crown']).toBe(5250); // 4000-6500
    expect(EGP_STARTING_PRICES['Veneer — per Tooth']).toBe(4700); // 3600-5800
    expect(EGP_STARTING_PRICES['Implant Placement — Fixture Only']).toBe(21000); // 16000-26000
    expect(EGP_STARTING_PRICES['Fixed Metal Braces — Full Case']).toBe(18000); // 14000-23000
    expect(EGP_STARTING_PRICES['Laser Teeth Whitening']).toBe(4200); // 3200-5200
    expect(EGP_STARTING_PRICES['CBCT Scan']).toBe(1200); // Cairo list, a scan the Delta range does not name
  });

  // A catalogue is read by a person deciding what to charge, so the relations between entries carry information: a molar
  // root canal costs more than an anterior one, a surgical extraction more than a simple one, an implant more than the
  // crown that sits on it. A price entered against the wrong line breaks one of these.
  it('keeps the relations a dentist would expect between related services', () => {
    const price = (name: string) => EGP_STARTING_PRICES[name];
    expect(price('Root Canal Therapy — Molar')).toBeGreaterThan(price('Root Canal Therapy — Anterior / Premolar'));
    expect(price('Surgical Extraction / Wisdom Tooth Removal')).toBeGreaterThan(price('Simple Extraction'));
    expect(price('Composite Filling — Posterior')).toBeGreaterThan(price('Amalgam Filling'));
    expect(price('Implant Placement — Fixture Only')).toBeGreaterThan(price('Implant Crown'));
    expect(price('Implant and Crown Package')).toBeGreaterThan(price('Implant Placement — Fixture Only'));
    expect(price('Veneer — per Tooth')).toBeGreaterThan(price('Composite Filling — Anterior'));
    expect(price('Endodontic Retreatment')).toBeGreaterThan(price('Root Canal Therapy — Molar'));
    expect(price('Hollywood Smile — Eight Teeth')).toBeGreaterThan(price('Veneer — per Tooth') * 6);
    expect(price('Pulpectomy — Primary Tooth')).toBeLessThan(price('Root Canal Therapy — Anterior / Premolar'));
    expect(price('Primary Tooth Extraction')).toBeLessThan(price('Simple Extraction'));
    expect(price('Clear Aligner Therapy')).toBeGreaterThan(price('Fixed Metal Braces — Full Case'));
    expect(price('Lingual Braces')).toBeGreaterThan(price('Ceramic Braces'));
  });

  it('covers every category the catalogue seeds, with a price in each', () => {
    const categories = new Set(DENTAL_CATALOGUE.map((entry) => entry.category));
    expect([...categories].sort()).toEqual(DENTAL_CATEGORIES.map((category) => category.name).sort());
    for (const category of DENTAL_CATEGORIES) {
      const entries = DENTAL_CATALOGUE.filter((entry) => entry.category === category.name);
      expect(entries.length).toBeGreaterThan(0);
      for (const entry of entries) expect(EGP_STARTING_PRICES[entry.name]).toBeGreaterThan(0);
    }
  });
});

/**
 * Owner decision 2026-12-24 (the six overlaps the catalogue flags): of each pair exactly one entry is the one that bills -
 * both, for the two sedation levels, which stay billable because the level is a clinical choice and are held apart by their
 * exclusive group. The seed carries the decision as the `review` note the seeder reads: an entry that has one is created
 * inactive, an entry without one bills. These cases hold the pairs, so a later edit cannot put both halves back on a bill.
 */
describe('dental catalogue: one billable entry per flagged overlap', () => {
  const byCode = (code: string) => {
    const found = DENTAL_CATALOGUE.find((row) => row.code === code);
    if (!found) throw new Error(`the catalogue has no entry ${code}`);
    return found;
  };
  const byName = (name: string) => {
    const found = DENTAL_CATALOGUE.find((row) => row.name === name);
    if (!found) throw new Error(`the catalogue has no entry named ${name}`);
    return found;
  };

  it('keeps the stainless steel crown for a primary tooth and retires the unspecified pediatric crown', () => {
    expect(byCode('DENT-21').review).toBeUndefined();
    expect(byCode('DENT-67').review).toBeDefined();
  });

  it('keeps the per-unit bridge and holds the retainer and the pontic as reference entries', () => {
    expect(byCode('DENT-42').review).toBeUndefined();
    expect(byName('Bridge Retainer').review).toBeDefined();
    expect(byName('Pontic').review).toBeDefined();
  });

  it('keeps the emergency visit and retires the separate pain relief line', () => {
    expect(byCode('DENT-3').review).toBeUndefined();
    expect(byName('Emergency Pain Relief').review).toBeDefined();
  });

  it('keeps treatment under general anesthesia as the package and retires the anesthesia line on its own', () => {
    expect(byCode('DENT-69').review).toBeUndefined();
    expect(byCode('DENT-73').review).toBeDefined();
  });

  it('bills both sedation levels, in one exclusive group so a visit takes one of them', () => {
    expect(byCode('DENT-72').review).toBeUndefined();
    expect(byCode('DENT-72').exclusive_group).toBe('sedation');
    expect(byName('Moderate Sedation').review).toBeUndefined();
    expect(byName('Moderate Sedation').exclusive_group).toBe('sedation');
  });

  it('keeps the implant and crown package and holds the fixture and the implant crown as reference entries', () => {
    expect(byCode('DENT-46').review).toBeUndefined();
    expect(byCode('DENT-45').review).toBeDefined();
    expect(byCode('DENT-43').review).toBeDefined();
  });

  it('leaves every other entry alone: the retired entries are the six, and only the sedation pair carries a group', () => {
    expect(DENTAL_CATALOGUE.filter((row) => row.review).map((row) => row.code ?? row.name).sort())
      .toEqual(['Bridge Retainer', 'DENT-43', 'DENT-45', 'DENT-67', 'DENT-73', 'Emergency Pain Relief', 'Pontic']);
    expect(DENTAL_CATALOGUE.filter((row) => row.exclusive_group).map((row) => row.code ?? row.name).sort())
      .toEqual(['DENT-72', 'Moderate Sedation']);
  });
});
