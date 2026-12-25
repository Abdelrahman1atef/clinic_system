import crypto from 'crypto';
import { runAsOrganization } from '../../shared/request-context';
import type { Organization, Prisma } from '@prisma/client';
import { AppError, notFound } from '../../shared/errors';
import { isImageKey, readImage, removeImage, storeImage } from '../../shared/images';
import * as limitService from '../limit/limit.service';
import { pick } from '../../shared/validation';
import * as organizationRepository from './organization.repository';
import { NEW_CLINIC_FREE_FOLLOW_UPS, NEW_CLINIC_SERVICES_NEED_DIAGNOSIS, ORGANIZATION_CREATE_FIELDS, ORGANIZATION_UPDATABLE_FIELDS } from './organization.constants';
import * as permissionService from '../permission/permission.service';
import * as clinicalCatalogService from '../clinical-catalog/clinical-catalog.service';
import * as communicationService from '../communication/communication.service';
import * as textSuggestionService from '../text-suggestion/text-suggestion.service';
import * as specialtyService from '../specialty/specialty.service';
import { writeWithCurrencyLock } from '../billing-settings/billing-settings.service';
import { currencyChanged } from '../../shared/currency-context';

/**
 * 021 (MVP v1.16 §5): `logo` stays the stored key (the audit diff of a replacement shows it); `logo_url` is where any
 * signed-in member reads the image (relative to the API base), or `null` when there is none.
 */
const serialize = (organization: Organization) => ({
  ...organization,
  logo_url: isImageKey(organization.logo) ? `/organizations/${organization.id}/logo` : null,
});

/** 021 research R33: the logo is uploaded as an image only — a free-text value (a URL) is refused, never stored. */
const refuseFreeTextLogo = (body: Record<string, unknown>) => {
  if (body.logo !== undefined) throw new AppError(422, 'organization.logo_upload_only', [{ field: 'logo', key: 'organization.logo_upload_only' }]);
};

/**
 * Spec §6 rule 1: a new organisation is born with the six system roles and their §20 grants, the clinical catalogue
 * (017) and the default message templates and automation (023 research R9) — and (live walk 2026-10-20, MVP §25 P32)
 * the default specialties of its type, as the console's provisioning gives them: a dental clinic made here (the
 * bootstrap and demo CLIs) had no specialty, so its dental and periodontal charts were read-only.
 */
/**
 * #250: what creating an organisation takes. The type says what the database now says - a name, a currency and a country - so a call that forgets one fails to
 * compile instead of failing at the insert. `Record<string, unknown>` could not express that, which is how nine call sites and two production scripts came to create
 * organisations with no country at all.
 */
export type CreateOrganizationInput = { name: string; currency: string; country: string } & Partial<
  Omit<Prisma.OrganizationCreateInput, 'name' | 'currency' | 'country'>
> & {
  /** 079 (specialty at setup): the specialties the setup chose - written once, right after the clinic row. Absent means
   * the default the type names (dentistry for a dental clinic, nothing for any other). */
  specialties?: specialtyService.AssignmentInput[];
};

export const createOrganization = async (body: CreateOrganizationInput) => {
  refuseFreeTextLogo(body);
  // #250: the three columns the database requires come from the typed input directly, not through the allow-list, so the value that reaches the insert is known to
  // carry them. The rest is still allow-listed, which is what stops a request body setting a column nobody chose.
  const { name, currency, country } = body;
  const data = { ...pick(body, ORGANIZATION_CREATE_FIELDS), name, currency, country } as Prisma.OrganizationCreateInput;
  // 028: the new organisation's id is chosen first so its row, roles, catalogue and templates are all written as that
  // organisation (a policy only lets a row through whose organisation is the transaction's).
  const id = crypto.randomUUID();
  return runAsOrganization(id, async () => {
    // 052 (MVP v1.50 §5): a new clinic starts with one free follow-up per consultation, as the console's provisioning does.
    const organization = await organizationRepository.create({ free_follow_ups: NEW_CLINIC_FREE_FOLLOW_UPS, services_need_diagnosis: NEW_CLINIC_SERVICES_NEED_DIAGNOSIS, ...data, id });
    // 045 (§12 rule 36): the seeding below and the first requests use the new clinic's currency digits.
    await currencyChanged(organization.id, organization.currency);
    await specialtyService.assignInitial(organization.id, await specialtyService.resolveInitial(organization.type, body.specialties));
    await permissionService.provisionDefaultRoles(organization.id);
    await clinicalCatalogService.seedOrganization(organization.id);
    await communicationService.seedOrganization(organization.id);
    // 040 (MVP v1.36 §3 S8): the bilingual starter suggestions (insert-only).
    await textSuggestionService.seedOrganization(organization.id);
    return serialize(organization);
  });
};

/** Tenant isolation: callers only ever see their own organisation (foreign ids look like 404s). */
const findOwn = async (id: string, callerOrganizationId?: string) => {
  if (callerOrganizationId && id !== callerOrganizationId) throw notFound('errors.organization_not_found');
  const organization = await organizationRepository.findById(id);
  if (!organization) throw notFound('errors.organization_not_found');
  return organization;
};

export const getOrganization = async (id: string, callerOrganizationId?: string) => serialize(await findOwn(id, callerOrganizationId));

export const updateOrganization = async (id: string, body: Record<string, unknown>, callerOrganizationId?: string) => {
  const current = await findOwn(id, callerOrganizationId);
  refuseFreeTextLogo(body);
  const data = pick(body, ORGANIZATION_UPDATABLE_FIELDS) as Prisma.OrganizationUpdateInput;
  // 054 (MVP v1.54 §5, FR-006): saving the Follow-up policy card (window and allowance) is the owner's choice — the first save
  // clears the Finish setup item; a later save keeps the first stamp.
  if (('follow_up_window_days' in data || 'free_follow_ups' in data) && !current.follow_up_policy_confirmed_at) {
    data.follow_up_policy_confirmed_at = new Date();
  }
  // MVP v1.37 §12 rule 34: the same currency lock as Billing settings (checked and written under the clinic's currency lock - audit C5-20).
  const updated = await writeWithCurrencyLock(current.id, current.currency, body.currency, (tx) => organizationRepository.update(id, data, tx));
  // 045 (§12 rule 36): the cached currency digits follow the change at once.
  if (updated.currency !== current.currency) await currencyChanged(id, updated.currency);
  return serialize(updated);
};

/**
 * 021 US17 (FR-112, MVP v1.16 §5): replaces the logo. The new file is written first and its key saved; only then is
 * the previous file removed — a refused or failed upload leaves the previous logo in place (§21 edge case 8). The
 * audit middleware records the replacement as an `update` of the organisation (the `logo` key before and after).
 */
export const uploadLogo = async (id: string, file: { buffer: Buffer }, callerOrganizationId?: string) => {
  const organization = await findOwn(id, callerOrganizationId);
  const bytes = file.buffer.length;
  // 028 (P36): the logo's bytes count against the plan's storage (a replacement only adds the difference).
  return limitService.guard(organization.id, [{ kind: 'storage_bytes', add: bytes - (organization.logo_bytes ?? 0) }], async () => {
    const key = await storeImage({ organizationId: organization.id, kind: 'logo', ownerId: organization.id, file });
    let updated: Organization;
    try {
      updated = await organizationRepository.update(id, { logo: key, logo_bytes: bytes });
    } catch (error) {
      await removeImage(key);
      throw error;
    }
    if (organization.logo !== key) await removeImage(organization.logo);
    return serialize(updated);
  });
};

/** The logo for the top bar — any signed-in member of the organisation; 404 while there is none (the bar shows the name). */
export const openLogo = async (id: string, callerOrganizationId?: string) => {
  const organization = await findOwn(id, callerOrganizationId);
  const image = await readImage(organization.logo, organization.id);
  if (!image) throw notFound('organization.logo_missing');
  return image;
};
