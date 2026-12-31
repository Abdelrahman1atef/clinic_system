import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PreviewTable } from '../../../components/patient-import/PreviewTable';
import * as patientImportsApi from '../../../api/patient-imports';
import { saveBlob } from '../../../utils/download';
import { ApiError } from '../../../api/client';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { localToday } from '../../../utils/date';

vi.mock('../../../api/patient-imports');
vi.mock('../../../utils/download', () => ({ saveBlob: vi.fn(), openBlobInTab: vi.fn(), jsonBlob: vi.fn() }));

const summary = (over: Partial<patientImportsApi.PatientImportSummary> = {}): patientImportsApi.PatientImportSummary => ({
  id: 'imp1',
  branch: { id: 'br1', name: 'Main', name_ar: null },
  file_name: 'patients.csv',
  status: 'previewed',
  total_rows: 5,
  ready_count: 3,
  incomplete_count: 0,
  duplicate_count: 0,
  refused_count: 2,
  created_count: 0,
  skipped_count: 0,
  removed_count: 0,
  kept_count: 0,
  ignored_columns: [],
  created_by: { id: 'u1', name: 'Admin User', name_ar: null },
  applied_by: null,
  undone_by: null,
  applied_at: null,
  undone_at: null,
  expires_at: null,
  created_at: '2026-11-06T08:00:00.000Z',
  can_apply: true,
  can_discard: true,
  can_undo: false,
  ...over,
} as patientImportsApi.PatientImportSummary);

const openRefused = async () => {
  renderPage(<PreviewTable preview={summary()} ticked={new Set()} onToggleTick={() => undefined} />);
  await userEvent.click(screen.getByRole('radio', { name: /Refused/ }));
};

/** 062 (FR-051): downloading the refused rows never fails silently. */
describe('<PreviewTable> refused rows download', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(patientImportsApi.rows).mockReset().mockResolvedValue({ items: [], total: 0 });
    vi.mocked(patientImportsApi.refusedRowsCsv).mockReset();
    vi.mocked(saveBlob).mockClear();
  });

  it('labels the source file row and does not add a display position column', async () => {
    vi.mocked(patientImportsApi.rows).mockResolvedValue({
      items: [{ n: 2, incomplete: false, values: { first_name: 'Ahmed', last_name: 'Saleh', phone: '+966500000001' } }],
      total: 1,
    });
    renderPage(<PreviewTable preview={summary()} ticked={new Set()} onToggleTick={() => undefined} />);

    await screen.findByTestId('import-row-2');
    expect(screen.queryByRole('columnheader', { name: '#' })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'File row' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '2' })).toBeInTheDocument();
  });

  it('labels the source sheet row in Arabic without adding a display position column', async () => {
    await switchLanguage('ar');
    vi.mocked(patientImportsApi.rows).mockResolvedValue({
      items: [{ n: 2, incomplete: false, values: { first_name: 'أحمد', last_name: 'صالح', phone: '+966500000001' } }],
      total: 1,
    });
    renderPage(<PreviewTable preview={summary()} ticked={new Set()} onToggleTick={() => undefined} />);

    await screen.findByTestId('import-row-2');
    expect(screen.queryByRole('columnheader', { name: '#' })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'صف الملف' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '2' })).toBeInTheDocument();
  });

  it('spans duplicate empty state across the manual columns without a display number', async () => {
    vi.mocked(patientImportsApi.rows).mockResolvedValue({ items: [], total: 0 });
    renderPage(<PreviewTable preview={summary({ duplicate_count: 1 })} ticked={new Set()} onToggleTick={() => undefined} />);
    await userEvent.click(screen.getByRole('radio', { name: /Possible duplicates/ }));

    expect(screen.queryByRole('columnheader', { name: '#' })).not.toBeInTheDocument();
    expect((await screen.findByText('No rows in this group')).closest('td')).toHaveAttribute('colspan', '6');
  });

  it('saves the refused rows as a CSV', async () => {
    const blob = new Blob(['row,reason']);
    vi.mocked(patientImportsApi.refusedRowsCsv).mockResolvedValue(blob);
    await openRefused();
    await userEvent.click(await screen.findByRole('button', { name: 'Download refused rows' }));
    // 062 FR-050: the name carries the day, never the preview's id
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(blob, `patient-import-refused-${localToday()}.csv`));
  });

  it('offers the same rows as an Excel file (062 FR-041)', async () => {
    vi.mocked(patientImportsApi.refusedRowsCsv).mockResolvedValue(new Blob(['row,reason\r\n1,"no phone"']));
    await openRefused();
    await userEvent.click(await screen.findByRole('button', { name: 'Download refused rows as Excel' }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), `patient-import-refused-${localToday()}.xlsx`));
  });

  it('shows an error toast with the reference when the download is refused', async () => {
    vi.mocked(patientImportsApi.refusedRowsCsv).mockRejectedValue(new ApiError(500, 'boom', {}, undefined, 'ref-csv'));
    await openRefused();
    await userEvent.click(await screen.findByRole('button', { name: 'Download refused rows' }));
    expect(await screen.findByText('Could not produce the report (ref-csv)')).toBeInTheDocument();
    expect(saveBlob).not.toHaveBeenCalled();
  });
});
