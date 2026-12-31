import { nowInZone } from '../../src/shared/time';
import { prisma } from './db';

/**
 * The accounting period a payment made now belongs to, as the clinic itself reckons the day (#1213).
 *
 * The product decides a payment's day with `organizationToday` - `nowInZone(organization.timezone).date` (`invoice.service.ts:2401`, timezone read from the
 * organization row) - and posts the event to `effective_day.slice(0, 7) + '-01'` (`accounting.service.ts:232`). A fixture that builds that month from the
 * **UTC** month disagrees with it for the last hours of every month: at 21:00Z on 31 December a clinic on `Asia/Riyadh` (the default) is already in
 * January, so the posting looks for a period the fixture never created and the event is held in `review` instead of posted.
 *
 * This reads the same column the product reads and asks the same function what day it is, without importing the invoice service into a test setup file (its
 * import graph is the whole application, which is more than this needs). The assertion stays honest: if the product's day and the period ever disagree, the
 * suite still fails.
 */
export const clinicMonthStart = async (organization_id: string): Promise<Date> => {
  const { timezone } = await prisma.organization.findUniqueOrThrow({ where: { id: organization_id }, select: { timezone: true } });
  return new Date(`${nowInZone(timezone).date.slice(0, 7)}-01T00:00:00.000Z`);
};
