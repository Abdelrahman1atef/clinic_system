import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '../../../components/ui';
import { CsvButton } from '../../../components/reports/CsvButton';
import * as reportsApi from '../../../api/reports';
import * as download from '../../../utils/download';
import { makeApiError } from '../../mocks/api';
import { switchLanguage, t } from '../../setup';

vi.mock('../../../api/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/reports')>();
  return { ...actual, downloadCsv: vi.fn() };
});
vi.mock('../../../utils/download', () => ({ saveBlob: vi.fn() }));

const PARAMS = { from: '2026-10-01', to: '2026-10-08', group_by: 'day', branch_id: 'b1' };

const renderButton = (props: Partial<Parameters<typeof CsvButton>[0]> = {}) =>
  render(
    <ToastProvider>
      <CsvButton path="revenue" params={PARAMS} part="methods" table="By payment method" {...props} />
    </ToastProvider>
  );

/** 025 contracts/ui.md (*CsvButton*, FR-035): one click downloads the table with the screen's filters. */
describe('<CsvButton>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(reportsApi.downloadCsv).mockReset().mockResolvedValue({ blob: new Blob(['﻿Method,Received'], { type: 'text/csv' }), fileName: 'revenue-methods-2026-10-01-2026-10-08.csv' });
    vi.mocked(download.saveBlob).mockReset();
  });

  it('downloads the table with the same filters and its part, in one click', async () => {
    renderButton();
    await userEvent.click(screen.getByRole('button', { name: t('reports.csv.download_named', { table: 'By payment method' }) }));
    await waitFor(() => expect(download.saveBlob).toHaveBeenCalledTimes(1));
    expect(reportsApi.downloadCsv).toHaveBeenCalledWith('revenue', { ...PARAMS, part: 'methods' });
    expect(vi.mocked(download.saveBlob).mock.calls[0][1]).toBe('revenue-methods-2026-10-01-2026-10-08.csv');
  });

  it('offers the same table as an Excel file under the same name (062 FR-041)', async () => {
    renderButton();
    await userEvent.click(screen.getByRole('button', { name: t('reports.csv.download_xlsx_named', { table: 'By payment method' }) }));
    await waitFor(() => expect(download.saveBlob).toHaveBeenCalledTimes(1));
    expect(reportsApi.downloadCsv).toHaveBeenCalledWith('revenue', { ...PARAMS, part: 'methods' });
    expect(vi.mocked(download.saveBlob).mock.calls[0][1]).toBe('revenue-methods-2026-10-01-2026-10-08.xlsx');
  });

  it('sends no part when the report has one table', async () => {
    renderButton({ path: 'revenue/by-doctor', part: undefined, table: undefined });
    await userEvent.click(screen.getByRole('button', { name: new RegExp(t('reports.csv.download')) }));
    await waitFor(() => expect(reportsApi.downloadCsv).toHaveBeenCalledWith('revenue/by-doctor', PARAMS));
  });

  it('shows the server’s reason when the download is refused', async () => {
    vi.mocked(reportsApi.downloadCsv).mockRejectedValue(makeApiError(422, 'This table has more than 10,000 rows — narrow the period or choose a branch to download it'));
    renderButton();
    await userEvent.click(screen.getByRole('button', { name: t('reports.csv.download_named', { table: 'By payment method' }) }));
    expect(await screen.findByText('This table has more than 10,000 rows — narrow the period or choose a branch to download it')).toBeInTheDocument();
    expect(download.saveBlob).not.toHaveBeenCalled();
  });

  /**
   * #1188: `saveBlob` is synchronous and throws when the browser refuses the file. This button already caught it, because the save sits inside the
   * same `try` as the download - the case is here so that stays true, and so the shape is on record next to the files that had to change.
   */
  it('says so when the file itself cannot be saved', async () => {
    vi.mocked(download.saveBlob).mockImplementation(() => {
      throw new Error('the browser refused the download');
    });
    renderButton();
    await userEvent.click(screen.getByRole('button', { name: t('reports.csv.download_named', { table: 'By payment method' }) }));

    expect(await screen.findByText(t('errors.unexpected'))).toBeInTheDocument();
  });
});
