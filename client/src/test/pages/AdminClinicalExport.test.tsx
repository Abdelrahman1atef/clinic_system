import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminClinicalExport from '../../pages/AdminClinicalExport';
import * as exchangeApi from '../../api/exchange';
import * as download from '../../utils/download';
import { renderPage } from '../render';
import { switchLanguage, t } from '../setup';
import { localToday } from '../../utils/date';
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
vi.mock('../../utils/download', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../utils/download')>()), saveBlob: vi.fn() }));

// jsdom's Blob has no text() — read it back with FileReader.
const readBlobText = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });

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

/** Audit 2026-10-19 (A6-02): the default JSON cohort export was fetched and audited, but nothing was saved. */
describe('<AdminClinicalExport> saves the file', () => {
  const owner = { ...adminUser, permissions: [...adminUser.permissions, 'clinical_data:export_cohort'] };
  const rows = [{ patient_token: 'pt-1', birth_year: 1980, gender: 'female' }];

  beforeEach(() => {
    vi.mocked(exchangeApi.exportCohort).mockReset();
    vi.mocked(download.saveBlob).mockReset();
  });

  const render = () => renderPage(<AdminClinicalExport />, { route: '/admin/clinical-export', path: '/admin/clinical-export', user: owner });

  it('saves the default JSON export under its kind and the day', async () => {
    vi.mocked(exchangeApi.exportCohort).mockResolvedValue(rows);
    render();
    await userEvent.click(await screen.findByRole('button', { name: t('exchange.cohort.export') }));
    await waitFor(() => expect(download.saveBlob).toHaveBeenCalledTimes(1));
    expect(exchangeApi.exportCohort).toHaveBeenCalledWith(expect.objectContaining({ kind: 'chart', format: 'json' }));
    const [blob, name] = vi.mocked(download.saveBlob).mock.calls[0];
    expect(name).toBe(`cohort-export-chart-${localToday()}.json`);
    expect(blob.type).toBe('application/json');
    expect(JSON.parse(await readBlobText(blob))).toEqual(rows);
  });

  it('saves a CSV export as the file the API returned', async () => {
    const csv = new Blob(['patient_token\r\npt-1'], { type: 'text/csv' });
    vi.mocked(exchangeApi.exportCohort).mockResolvedValue(csv);
    render();
    await userEvent.selectOptions(await screen.findByLabelText(t('exchange.cohort.format')), 'csv');
    await userEvent.click(screen.getByRole('button', { name: t('exchange.cohort.export') }));
    await waitFor(() => expect(download.saveBlob).toHaveBeenCalledWith(csv, `cohort-export-chart-${localToday()}.csv`));
  });

  it('offers only the formats a cohort export has (the API refuses FHIR for a cohort)', async () => {
    render();
    const select = await screen.findByLabelText(t('exchange.cohort.format'));
    expect(within(select).queryByRole('option', { name: t('exchange.export.format_fhir') })).toBeNull();
    expect(within(select).getByRole('option', { name: t('exchange.export.format_json') })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: t('exchange.export.format_csv') })).toBeInTheDocument();
  });
});

/** Audit F-004 (spec X2): the perio data sets filter by exam type; the chart set has no such filter. */
describe('<AdminClinicalExport> exam type filter (F-004)', () => {
  const owner = { ...adminUser, permissions: [...adminUser.permissions, 'clinical_data:export_cohort'] };

  beforeEach(() => {
    vi.mocked(exchangeApi.exportCohort).mockReset().mockResolvedValue([]);
  });

  it('shows the exam type only for the perio data sets and sends it with the request', async () => {
    renderPage(<AdminClinicalExport />, { route: '/admin/clinical-export', path: '/admin/clinical-export', user: owner });
    await screen.findByLabelText(t('exchange.cohort.kind'));
    expect(screen.queryByLabelText(t('exchange.cohort.exam_type'))).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText(t('exchange.cohort.kind')), 'perio');
    await userEvent.selectOptions(await screen.findByLabelText(t('exchange.cohort.exam_type')), 'maintenance');
    await userEvent.click(screen.getByRole('button', { name: t('exchange.cohort.export') }));
    await waitFor(() => expect(exchangeApi.exportCohort).toHaveBeenCalledWith(expect.objectContaining({ kind: 'perio', exam_type: 'maintenance' })));
  });

  it('sends no exam type for the chart set, even after one was picked for a perio set', async () => {
    renderPage(<AdminClinicalExport />, { route: '/admin/clinical-export', path: '/admin/clinical-export', user: owner });
    await userEvent.selectOptions(await screen.findByLabelText(t('exchange.cohort.kind')), 'stability');
    await userEvent.selectOptions(await screen.findByLabelText(t('exchange.cohort.exam_type')), 'initial');
    await userEvent.selectOptions(screen.getByLabelText(t('exchange.cohort.kind')), 'chart');
    await userEvent.click(screen.getByRole('button', { name: t('exchange.cohort.export') }));
    await waitFor(() => expect(exchangeApi.exportCohort).toHaveBeenCalled());
    expect(vi.mocked(exchangeApi.exportCohort).mock.calls[0][0]).not.toHaveProperty('exam_type');
    expect(vi.mocked(exchangeApi.exportCohort).mock.calls[0][0]).toMatchObject({ kind: 'chart' });
  });
});
