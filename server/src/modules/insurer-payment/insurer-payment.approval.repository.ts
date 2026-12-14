import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export const findFinancialRequest = (args: Prisma.CareFinancialRequestFindFirstArgs) => prisma.careFinancialRequest.findFirst(args);
export const findFinancialRequests = (args: Prisma.CareFinancialRequestFindManyArgs) => prisma.careFinancialRequest.findMany(args);
export const findInsurerPaymentPreview = (id: string, organization_id: string) => prisma.insurerPayment.findFirst({
  where: { id, organization_id },
  select: { id: true, branch_id: true, reversed_at: true, allocations: { select: { id: true, invoice_id: true, amount: true }, orderBy: { invoice_id: 'asc' } } },
});
export const findInvoicesForApproval = (args: Prisma.InvoiceFindManyArgs) => prisma.invoice.findMany(args);
export const findEpisodesForApproval = (args: Prisma.CareEpisodeFindManyArgs) => prisma.careEpisode.findMany(args);
