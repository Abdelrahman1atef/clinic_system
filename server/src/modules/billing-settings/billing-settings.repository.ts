import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

const SETTINGS_SELECT = {
  vat_rate: true, vat_exempt_citizens: true, default_new_consultation_fee: true, default_follow_up_fee: true, payment_terms_days: true, currency: true, tax_id: true,
  // 037 (MVP v1.33 §12 rule 30): the clinic's maximum invoice discount.
  max_discount_pct: true,
  // 039 (MVP v1.35 §12 rule 33): payment before the waiting room.
  checkin_payment_required: true, checkin_payment_rule: true,
} as const;

export const findSettings = (organization_id: string) => prisma.organization.findUnique({ where: { id: organization_id }, select: SETTINGS_SELECT });

export const updateSettings = (organization_id: string, data: Prisma.OrganizationUpdateInput) =>
  prisma.organization.update({ where: { id: organization_id }, data, select: SETTINGS_SELECT });

/** The citizen exemption compares with the branch country (the organisation has none). */
export const branchCountry = async (branch_id: string) => (await prisma.branch.findUnique({ where: { id: branch_id }, select: { country: true } }))?.country ?? null;

const FEE_SELECT = { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, is_provider: true, new_consultation_fee: true, follow_up_fee: true } as const;

export const findProviders = (organization_id: string) =>
  prisma.user.findMany({ where: { organization_id, is_provider: true, status: 'active' }, select: FEE_SELECT, orderBy: [{ first_name: 'asc' }, { id: 'asc' }] });

export const findUser = (id: string, organization_id: string) => prisma.user.findFirst({ where: { id, organization_id }, select: FEE_SELECT });

export const updateFees = (id: string, data: Prisma.UserUpdateInput) => prisma.user.update({ where: { id }, data, select: FEE_SELECT });
