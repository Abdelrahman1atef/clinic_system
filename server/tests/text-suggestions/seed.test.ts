import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { TEXT_SUGGESTION_SEED } from '../../src/modules/text-suggestion/text-suggestion.seed';
import { MAX_BODY, MAX_TITLE, TEXT_SUGGESTION_CONTEXTS, TEXT_SUGGESTION_LANGUAGES } from '../../src/modules/text-suggestion/text-suggestion.constants';
import * as textSuggestionService from '../../src/modules/text-suggestion/text-suggestion.service';
import { createOrganization } from '../../src/modules/organization/organization.service';
import { provisionAllOrganizations } from '../../src/modules/permission/permission.service';
import { provisionTenant } from '../../src/modules/platform-tenant/platform-tenant.service';
import { foldSearchText } from '../../src/shared/arabic';

const ARABIC = /[؀-ۿ]/;

/** 040 (MVP v1.36 §3 S8): the bilingual starter set — inserted once per clinic, on every creation path and at boot. */
describe('text suggestion starter set', () => {
  let ctx: SeededContext;
  const seededOf = (organization_id: string) => prisma.textSuggestion.findMany({ where: { organization_id, seed_key: { not: null } } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('covers every kind of field in both languages with 6–8 short, complete sentences', () => {
    expect(new Set(TEXT_SUGGESTION_SEED.map((s) => s.seed_key)).size).toBe(TEXT_SUGGESTION_SEED.length);
    for (const context of TEXT_SUGGESTION_CONTEXTS) {
      for (const language of TEXT_SUGGESTION_LANGUAGES) {
        const rows = TEXT_SUGGESTION_SEED.filter((s) => s.context === context && s.language === language);
        expect({ context, language, count: rows.length >= 6 && rows.length <= 8 }).toEqual({ context, language, count: true });
        for (const s of rows) {
          expect(s.title.trim()).toBe(s.title);
          expect(s.title.length).toBeGreaterThan(0);
          expect(s.title.length).toBeLessThanOrEqual(MAX_TITLE);
          expect(s.body.length).toBeLessThanOrEqual(MAX_BODY);
          expect(s.seed_key).toBe(`${context}.${s.seed_key.split('.')[1]}.${language}`);
          if (language === 'ar') expect(s.body).toMatch(ARABIC);
          else expect(s.body).not.toMatch(ARABIC);
        }
      }
    }
  });

  it('inserts the starter set once — clinic-wide, active, folded for search; a second run adds nothing', async () => {
    expect(await textSuggestionService.seedOrganization(ctx.organizationId)).toBe(TEXT_SUGGESTION_SEED.length);
    const rows = await seededOf(ctx.organizationId);
    expect(rows).toHaveLength(TEXT_SUGGESTION_SEED.length);
    for (const r of rows) {
      expect(r).toMatchObject({ user_id: null, is_active: true, deleted_at: null });
      expect(r.search_text).toBe(foldSearchText(`${r.title} ${r.body}`));
    }
    expect(await textSuggestionService.seedOrganization(ctx.organizationId)).toBe(0);
    expect(await prisma.textSuggestion.count({ where: { organization_id: ctx.organizationId } })).toBe(TEXT_SUGGESTION_SEED.length);
  });

  it('never writes again a starter sentence the clinic edited, switched off or deleted', async () => {
    const [edited, switchedOff, removed] = await prisma.textSuggestion.findMany({ where: { organization_id: ctx.organizationId }, orderBy: { seed_key: 'asc' }, take: 3 });
    await prisma.textSuggestion.update({ where: { id: edited.id }, data: { body: 'Our own wording.' } });
    await prisma.textSuggestion.update({ where: { id: switchedOff.id }, data: { is_active: false } });
    await prisma.textSuggestion.update({ where: { id: removed.id }, data: { deleted_at: new Date() } });

    expect(await textSuggestionService.seedOrganization(ctx.organizationId)).toBe(0);
    expect((await prisma.textSuggestion.findUniqueOrThrow({ where: { id: edited.id } })).body).toBe('Our own wording.');
    expect((await prisma.textSuggestion.findUniqueOrThrow({ where: { id: switchedOff.id } })).is_active).toBe(false);
    expect((await prisma.textSuggestion.findUniqueOrThrow({ where: { id: removed.id } })).deleted_at).not.toBeNull();
  });

  it('adds a starter sentence that is missing (a later release) and nothing else', async () => {
    const missing = await prisma.textSuggestion.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'message_text.01.en' } });
    await prisma.textSuggestion.delete({ where: { id: missing.id } });
    expect(await textSuggestionService.seedOrganization(ctx.organizationId)).toBe(1);
  });

  it('runs when a clinic is created (createOrganization)', async () => {
    const created = await createOrganization({ name: 'Seeded Suggestions Clinic', currency: 'SAR', country: 'SA' });
    expect(await seededOf(created.id)).toHaveLength(TEXT_SUGGESTION_SEED.length);
  });

  it('runs when the console or a sign-up provisions a clinic (provisionTenant)', async () => {
    const result = await provisionTenant(
      {
        organization: { name: 'Provisioned Clinic', slug: 'provisioned-suggestions', type: 'dental_clinic', country: 'SA', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'ar' },
        branch: { name: 'Main', code: 'MAIN', country: 'SA' },
        owner: { first_name: 'Huda', last_name: 'Saleh', email: 'huda@provisioned.test' },
      },
      null,
    );
    const organization = await prisma.organization.findUniqueOrThrow({ where: { slug: 'provisioned-suggestions' } });
    expect(result).toBeTruthy();
    expect(await seededOf(organization.id)).toHaveLength(TEXT_SUGGESTION_SEED.length);
  });

  it('gives every existing clinic the starter set at boot (provisionAllOrganizations)', async () => {
    const existing = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Before 040', email: 'before040@test.clinic', phone: '+966500000056' } });
    expect(await prisma.textSuggestion.count({ where: { organization_id: existing.id } })).toBe(0);
    await provisionAllOrganizations();
    expect(await seededOf(existing.id)).toHaveLength(TEXT_SUGGESTION_SEED.length);
  });
});
