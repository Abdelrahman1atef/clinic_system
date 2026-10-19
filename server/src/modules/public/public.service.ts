import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import * as leadService from '../lead/lead.service';
import { remember, publicCatalogKey } from '../../shared/cache';
import * as specialtyService from '../specialty/specialty.service';
import * as planService from '../plan/plan.service';
import * as leadDemand from '../lead/lead.demand';

/**
 * 031 (MVP v1.26 §26 G14): what the public site reads — the registry (no declined specialty, honest request counts) and
 * the public plans. Cached ten minutes under the platform-level catalogue keys (`shared/cache.ts`) — a registry or plan
 * change shows within ten minutes (the static site itself changes only when it is rebuilt).
 */
const CATALOGUE_TTL_SECONDS = 10 * 60;

export const specialties = () =>
  remember(publicCatalogKey('specialties'), CATALOGUE_TTL_SECONDS, async () => {
    const [registry, counts] = await Promise.all([specialtyService.publicRegistry(), leadDemand.publicRequestCounts()]);
    return {
      version: new Date().toISOString(),
      regions: registry.regions,
      specialties: registry.specialties.map(({ id, ...s }) => ({ ...s, request_count: counts.get(id) ?? null })),
    };
  });

export const plans = () => remember(publicCatalogKey('plans'), CATALOGUE_TTL_SECONDS, async () => ({ plans: await planService.publicPlans() }));

// ---- writes (G15–G19) ------------------------------------------------------------------------------------------------------


export interface Attribution {
  utm?: Record<string, unknown> | null;
  first_touch?: Record<string, unknown> | null;
}

/** utm and first-touch kept small and flat — attribution, never personal data. */
const cleanAttribution = (a: Attribution | undefined) => {
  const flat = (o: Record<string, unknown> | null | undefined) =>
    o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'string' || typeof v === 'number').slice(0, 10).map(([k, v]) => [k.slice(0, 40), String(v).slice(0, 120)])) : null;
  return { utm: flat(a?.utm), first_touch: flat(a?.first_touch) };
};

export interface SpecialtyRequestInput {
  specialty?: string | null;
  specialty_text?: string | null;
  name: string;
  role: string;
  clinic_name?: string | null;
  country: string;
  city?: string | null;
  phone?: string | null;
  email?: string | null;
  need?: string | null;
  design_partner?: boolean;
  consents: { contact: true; marketing?: boolean; progress?: boolean };
  language?: 'ar' | 'en' | null;
  attribution?: Attribution;
}

const specialtyField = () => new AppError(400, 'errors.validation_error', [{ field: 'specialty', key: 'errors.public_specialty_unknown' }]);

export const specialtyRequest = async (input: SpecialtyRequestInput) => {
  const named = input.specialty?.trim() ? await specialtyService.publicIdOfSlug(input.specialty.trim()) : null;
  if (input.specialty?.trim() && !named) throw specialtyField();
  return leadService.submitFromPublicSite(
    {
      source: 'specialty_request',
      contact: { name: input.name, clinic_name: input.clinic_name, role: input.role, city: input.city, country: input.country, phone: input.phone, email: input.email, language: input.language },
      interest: named ? { specialty_id: named.id } : { requested_specialty_text: input.specialty_text },
      consents: { contact: true, marketing: input.consents.marketing === true, progress: input.consents.progress === true, text_version: env.CONSENT_TEXT_VERSION },
      lawful_basis: 'own_request',
      contact_origin: 'public_site',
      attribution: cleanAttribution(input.attribution),
      request: { specialty_id: named?.id ?? null, free_text: named ? null : input.specialty_text, design_partner_interest: input.design_partner === true, notify_on_progress: input.consents.progress === true },
    },
    { note: input.need }
  );
};

export interface DemoRequestInput {
  name: string;
  clinic_name: string;
  role: string;
  city: string;
  country: string;
  phone: string;
  email?: string | null;
  preferred_time: 'morning' | 'afternoon' | 'evening' | 'any';
  channel: 'call' | 'whatsapp' | 'video';
  specialty?: string | null;
  consents: { contact: true; marketing?: boolean };
  language?: 'ar' | 'en' | null;
  attribution?: Attribution;
}

export const demoRequest = async (input: DemoRequestInput) => {
  const named = input.specialty?.trim() ? await specialtyService.publicIdOfSlug(input.specialty.trim()) : null;
  return leadService.submitFromPublicSite(
    {
      source: 'demo_request',
      contact: { name: input.name, clinic_name: input.clinic_name, role: input.role, city: input.city, country: input.country, phone: input.phone, email: input.email, language: input.language },
      interest: named ? { specialty_id: named.id } : undefined,
      consents: { contact: true, marketing: input.consents.marketing === true, text_version: env.CONSENT_TEXT_VERSION },
      lawful_basis: 'own_request',
      contact_origin: 'public_site',
      attribution: cleanAttribution(input.attribution),
    },
    { demo: { preferred_slot: input.preferred_time, channel: input.channel } }
  );
};

export const unsubscribeStatus = (token: unknown) => leadService.unsubscribeStatus(token);

export const unsubscribe = async (token: unknown) => {
  if (!(await leadService.unsubscribe(token))) throw new AppError(400, 'errors.validation_error', [{ field: 'token', key: 'validation.invalid_value' }]);
  return { status: 'unsubscribed' as const };
};
