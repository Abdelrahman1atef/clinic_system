import { logger } from '../config/logger';
import * as organizationRepository from '../modules/organization/organization.repository';
import { currentContext, setOrganizationLoader } from './request-context';
import { formatAmount, fromMinor, minorDigits, toMinor, zeroAmount } from './currency-units';

/**
 * 045 (MVP v1.43 §12 rule 36; audit 2026-10-25 FIN-04): clinic money in the clinic currency's minor digits, without passing
 * them through every call. The digits are loaded into the request context once its organisation is known — by
 * `authenticate` and the console's tenant scope for a request, by `runAsOrganization` for a job, a worker or a CLI step —
 * and these helpers read them. Importing this file registers the loader, so any module that formats clinic money has it.
 * The pure rules (`shared/billing-math.ts`, `shared/currency-units.ts`) keep explicit digits; platform (SaaS) billing never
 * uses these (SAR, `shared/subscription-math.ts`).
 */
setOrganizationLoader(async (ctx) => {
  if (ctx.organizationId && ctx.currencyDigits === undefined) ctx.currencyDigits = minorDigits(await organizationRepository.findCurrency(ctx.organizationId));
});

let warned = false;

/** The current clinic's currency digits — 2 outside any clinic. */
export const clinicDigits = (): number => {
  const ctx = currentContext();
  if (ctx?.currencyDigits !== undefined) return ctx.currencyDigits;
  if (ctx?.organizationId) {
    // A clinic context that skipped the loader would silently round fils away: loud in tests, logged once otherwise.
    if (process.env.NODE_ENV === 'test') throw new Error('The clinic currency digits were not loaded for this organisation context');
    if (!warned) logger.warn('Clinic currency digits not loaded; two decimals used', { organization_id: ctx.organizationId });
    warned = true;
  }
  return 2;
};

/** A clinic amount (number or "12.345") in integer minor units of the clinic currency. */
export const toUnits = (value: number | string): number => toMinor(value, clinicDigits());

/** Integer minor units of the clinic currency written with its digits. */
export const fromUnits = (minor: number): string => fromMinor(minor, clinicDigits());

/** A clinic amount rounded half-up to the clinic currency's digits and written with them ("12.345", "12.50"). */
export const amount = (value: number | string | { toString(): string }): string => formatAmount(value.toString(), clinicDigits());

/** Zero in the clinic currency's digits. */
export const zero = (): string => zeroAmount(clinicDigits());
