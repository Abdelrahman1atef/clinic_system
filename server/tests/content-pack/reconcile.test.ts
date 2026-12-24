import {
  canonicalJson, classify, fingerprint, pendingReview, reconcile, summarise,
  type PackEntry, type PackRow,
} from '../../src/shared/content-pack';

/**
 * Pre-recorded clinic content that updates with the product (docs/agents/content-packs.md, #604).
 *
 * The rule under test: an update writes a row only while its content is still exactly what the product shipped
 * last time. No database is involved — the decision is a pure function of the shipped entry and the row.
 */
const entry = (content: Partial<Record<string, unknown>> = {}, seed_key = 'allergy.penicillin'): PackEntry => ({
  seed_key,
  content: { kind: 'allergy', name: 'Penicillin', name_ar: 'البنسلين', synonyms: ['penicillin'], code: null, ...content },
});

const rowAt = (shipped: PackEntry, over: Partial<PackRow> = {}): PackRow => ({
  seed_key: shipped.seed_key,
  deleted: false,
  content: shipped.content,
  seed_hash: fingerprint(shipped.content),
  ...over,
});

describe('content pack: reconcile', () => {
  it('writes the corrected content over an entry the clinic never touched', () => {
    const v1 = entry();
    const v2 = entry({ name_ar: 'بنسلين (مضاد حيوي)' });
    expect(classify(v2, rowAt(v1))).toMatchObject({ action: 'update', fingerprint: fingerprint(v2.content) });
  });

  it('never overwrites an entry the clinic edited, and offers it instead', () => {
    const v1 = entry();
    const edited = rowAt(v1, { content: { ...v1.content, name_ar: 'اسم كتبته العيادة' } });
    const v2 = entry({ name_ar: 'صياغة جديدة' });
    expect(classify(v2, edited)).toMatchObject({ action: 'review', reason: 'edited' });
  });

  it('stops raising a difference the owner has decided to keep', () => {
    const v1 = entry();
    const v2 = entry({ name_ar: 'صياغة جديدة' });
    // "Keep mine" records the new fingerprint and changes no text.
    const kept = rowAt(v1, { content: { ...v1.content, name_ar: 'اسم كتبته العيادة' }, seed_hash: fingerprint(v2.content) });
    expect(classify(v2, kept)).toEqual({ seed_key: v1.seed_key, action: 'skip', reason: 'current' });
  });

  it('never resurrects an entry the clinic deleted or switched off', () => {
    const v1 = entry();
    expect(classify(entry({ name: 'Penicillin V' }), rowAt(v1, { deleted: true }))).toEqual({
      seed_key: v1.seed_key, action: 'skip', reason: 'removed-by-clinic',
    });
  });

  it('inserts an entry the clinic does not have', () => {
    expect(classify(entry(), null)).toMatchObject({ action: 'insert' });
  });

  it('treats a row seeded before seed_hash existed as unknown, never as clean', () => {
    const v1 = entry();
    const legacy = rowAt(v1, { seed_hash: null });
    // Content still matches the pack: only the provenance is adopted, nothing is written.
    expect(classify(v1, legacy)).toMatchObject({ action: 'adopt' });
    // Content differs from the pack: it may be the clinic's edit or an older release, so it is offered, not written.
    expect(classify(entry({ name_ar: 'جديد' }), legacy)).toMatchObject({ action: 'review', reason: 'unknown-base' });
    // The same row the clinic clearly edited is unknown too — the column is what makes the difference.
    expect(classify(entry({ name_ar: 'جديد' }), rowAt(v1, { seed_hash: null, content: { ...v1.content, name_ar: 'قديم' } })))
      .toMatchObject({ action: 'review', reason: 'unknown-base' });
  });

  it('changes nothing on a second pass', () => {
    const v2 = entry({ name_ar: 'بنسلين (مضاد حيوي)' });
    const afterWrite = rowAt(v2);
    expect(classify(v2, afterWrite)).toEqual({ seed_key: v2.seed_key, action: 'skip', reason: 'current' });
  });

  it('fingerprints content, not key order, and refuses an undefined that JSON would drop', () => {
    expect(fingerprint({ name: 'A', name_ar: 'أ', synonyms: ['x', 'y'] }))
      .toBe(fingerprint({ synonyms: ['x', 'y'], name_ar: 'أ', name: 'A' }));
    expect(fingerprint({ name: 'A', synonyms: ['x', 'y'] })).not.toBe(fingerprint({ name: 'A', synonyms: ['y', 'x'] }));
    expect(() => canonicalJson({ name: 'A', name_ar: undefined })).toThrow(/undefined/);
    expect(fingerprint({ name: 'A' })).toMatch(/^[0-9a-f]{64}$/);
  });

  it('decides a pack of sentences the same way, with the clinic state left out of the content', () => {
    // The text-suggestion pack ships `title`/`body`; `sort_order`, `is_active` and `deleted_at` stay the clinic's.
    const shipped = { seed_key: 'clinical_notes.02.en', content: { title: 'Treatment explained', body: 'Options explained; the patient agreed.' } };
    const edited: PackRow = {
      seed_key: shipped.seed_key,
      deleted: false,
      content: { title: 'Treatment explained', body: 'The clinic rewrote this sentence.' },
      // Seeded from the previous release's wording and then rewritten by the clinic: the recorded base is that older
      // text. (`seed_hash` equal to the wording shipping now is a "keep mine" row - the case above, which stays current.)
      seed_hash: fingerprint({ title: 'Treatment explained', body: 'Options were explained and the patient agreed.' }),
    };
    expect(classify(shipped, edited)).toMatchObject({ action: 'review', reason: 'edited' });
    expect(classify(shipped, { ...edited, deleted: true })).toEqual({ seed_key: shipped.seed_key, action: 'skip', reason: 'removed-by-clinic' });
    expect(classify(shipped, { ...edited, content: shipped.content, seed_hash: fingerprint(shipped.content) })).toMatchObject({ action: 'skip', reason: 'current' });
  });

  it('decides a whole pack and counts what a release did', () => {
    const v1 = entry({ name: 'Old', name_ar: 'قديم', synonyms: [] });
    const v2 = entry({ name: 'New', name_ar: 'جديد', synonyms: [] });
    const entries = ['k1', 'k2', 'k3', 'k4'].map((seed_key) => ({ seed_key, content: v2.content }));
    const rows: PackRow[] = [
      { seed_key: 'k1', deleted: false, content: v2.content, seed_hash: fingerprint(v2.content) },
      { seed_key: 'k2', deleted: false, content: { ...v1.content, name_ar: 'كتبتها العيادة' }, seed_hash: fingerprint(v1.content) },
      { seed_key: 'k3', deleted: true, content: v1.content, seed_hash: fingerprint(v1.content) },
    ];
    const decisions = reconcile(entries, rows);
    expect(decisions).toHaveLength(4);
    expect(summarise(decisions)).toEqual({ added: 1, updated: 0, to_review: 1, adopted: 0, unchanged: 1, kept_as_removed: 1 });
    expect(pendingReview(decisions).map((d) => d.seed_key)).toEqual(['k2']);
  });
});
