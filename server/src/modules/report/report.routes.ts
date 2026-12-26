import { Router, type RequestHandler } from 'express';
import type { ValidationChain } from 'express-validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission, requireRoles } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';
import { reportHandler } from './report.controller';
import * as reportService from './report.service';
import { reviewHistoricalRefunds } from './report.historical-refunds';
import {
  validateAppointments, validateDashboard, validateNoShows, validateOutstanding, validatePatients, validateRevenue, validateRevenueByDoctor,
  validateRevenueByService, validateHistoricalRefunds, validateOverview, validateOverviewDrill,
} from './report.validator';

/**
 * Mounted at /api/v1/reports (025, MVP v1.20 §15 *Reporting Amendment* — the eight read-only report routes). Every
 * route needs a JWT and Reports Read; the service narrows the answer by the grant's scope (rule 3). Not in
 * `audit.registry.ts`: on-screen reads are not recorded, CSV downloads are (by the service, rule 15).
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);

/** The contract names 422 for field errors. */
const validate422 = validateRequestWith(422);

/** The middleware in front of every report route: Reports Read, the route's query chains, 422 on a field error. */
export const reportGuard = (validators: ValidationChain[]): RequestHandler[] => [requirePermission('reports', 'read'), ...validators, validate422];

// Each route: `...reportGuard(validateX)` and `reportHandler(reportService.getX)`.

// US1 — rule 1: the day at a glance (every scope; the accountant's money only, the doctor's own day).
router.get('/dashboard', ...reportGuard(validateDashboard), reportHandler(reportService.getDashboard));
// 079 WP-13 T081-01 — one answer composed of the reports below, each figure naming the report that owns it.
router.get('/overview', ...reportGuard(validateOverview), reportHandler(reportService.getOverview));
// 079 WP-13 T081-02 - a figure of that answer to its breakdown to its rows, all projected from the one report answer behind the figure.
router.get('/overview/drill', ...reportGuard(validateOverviewDrill), reportHandler(reportService.getOverviewDrill));
// US2 — rules 5–7: revenue, by doctor, by service (`all`, `financial`, the doctor's own attributed money).
router.get('/revenue', ...reportGuard(validateRevenue), reportHandler(reportService.getRevenue));
router.get('/revenue/by-doctor', ...reportGuard(validateRevenueByDoctor), reportHandler(reportService.getRevenueByDoctor));
router.get('/revenue/by-service', ...reportGuard(validateRevenueByService), reportHandler(reportService.getRevenueByService));
// US3 — rule 11: who owes the clinic money (`all`, `financial`; the doctor's summary scope is refused).
router.get('/outstanding', ...reportGuard(validateOutstanding), reportHandler(reportService.getOutstanding));
router.get('/historical-refund-debt', requireRoles(['owner']), ...reportGuard(validateHistoricalRefunds), reportHandler(reviewHistoricalRefunds));
// US4 — rules 8–9: appointments and no-shows (`all`, the doctor's own; the accountant is refused).
router.get('/appointments', ...reportGuard(validateAppointments), reportHandler(reportService.getAppointments));
router.get('/no-shows', ...reportGuard(validateNoShows), reportHandler(reportService.getNoShows));
// US5 — rule 10: patients seen, new and returning, registrations by source (`all`; the doctor's own without acquisition).
router.get('/patients', ...reportGuard(validatePatients), reportHandler(reportService.getPatients));

export default router;
