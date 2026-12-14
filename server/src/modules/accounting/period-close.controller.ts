import type { Response } from 'express';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { forbidden, notFound } from '../../shared/errors';
import { withRequestOrganization } from '../../config/db';
import { successResponse } from '../../utils/response';
import { periodMonthBody, periodReopenBody } from './period-close.validator';
import { periodCloseChecklist, publishAccountingPeriod, reopenAccountingPeriod } from './period-close.service';

async function activeBook(tx: Parameters<Parameters<typeof withRequestOrganization>[1]>[0], organizationId: string) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: organizationId, activated_at: { not: null } }, select: { id: true } });
  if (!book) throw notFound('accounting.book_not_activated');
  return book.id;
}
export async function getPeriodCloseChecklist(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const { organization_id: organizationId } = currentUser(req); const { month_start } = periodMonthBody(req);
  return successResponse(res, await withRequestOrganization(organizationId, async (tx) => {
    const bookId = await activeBook(tx, organizationId); return periodCloseChecklist(tx, organizationId, bookId, month_start);
  }));
}
export async function closePeriod(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const { id: actorId, organization_id: organizationId } = currentUser(req); const { month_start } = periodMonthBody(req);
  return successResponse(res, await withRequestOrganization(organizationId, async (tx) => {
    const bookId = await activeBook(tx, organizationId); return publishAccountingPeriod(tx, { organizationId, bookId, start: month_start, actorId });
  }));
}
export async function reopenPeriod(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const { id: actorId, organization_id: organizationId } = currentUser(req); const { month_start, reason } = periodReopenBody(req);
  return successResponse(res, await withRequestOrganization(organizationId, async (tx) => {
    const bookId = await activeBook(tx, organizationId); return reopenAccountingPeriod(tx, { organizationId, bookId, start: month_start, actorId, reason });
  }));
}
