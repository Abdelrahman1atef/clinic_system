import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import AdminClinicalExport from '../../pages/AdminClinicalExport';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, doctorUser } from '../mocks/api';

/**
 * 021 US14 (clinical_exchange) T133 — "admin cohort page" (FR-088, §20: clinical_data:export_cohort). The cohort
 * (multi-patient) export page is gated behind `clinical_data:export_cohort` (Owner/Admin only) — planned
 * `client/src/pages/AdminClinicalExport.tsx` (T136), routed per plan.md behind `RequirePermission`.
 *
 * The page does not exist yet — this suite is written first and is expected to fail to resolve/run until then.
 */
vi.mock('../../api/exchange', () => ({
  exportCohort: vi.fn().mockResolvedValue(new Blob()),
}));

describe('<AdminClinicalExport> (cohort export, clinical_data:export_cohort)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('renders the cohort export form for a user holding clinical_data:export_cohort', async () => {
    const owner = { ...adminUser, permissions: [...adminUser.permissions, 'clinical_data:export_cohort'] };
    renderPage(<AdminClinicalExport />, { route: '/admin/clinical-export', path: '/admin/clinical-export', user: owner });
    expect(await screen.findByRole('heading', { name: /export/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /export/i })).toBeInTheDocument();
  });

  it('is always anonymised, with no anonymise toggle to turn off (FR-089: a cohort export is always anonymised)', async () => {
    const owner = { ...adminUser, permissions: [...adminUser.permissions, 'clinical_data:export_cohort'] };
    renderPage(<AdminClinicalExport />, { route: '/admin/clinical-export', path: '/admin/clinical-export', user: owner });
    await screen.findByRole('heading', { name: /export/i });
    expect(screen.queryByRole('checkbox', { name: /anonymi[sz]e/i })).not.toBeInTheDocument();
  });

  it('a doctor without clinical_data:export_cohort does not see the form (route guard redirects elsewhere)', async () => {
    renderPage(<AdminClinicalExport />, { route: '/admin/clinical-export', path: '/admin/clinical-export', user: doctorUser });
    expect(screen.queryByRole('heading', { name: /export/i })).not.toBeInTheDocument();
  });
});
