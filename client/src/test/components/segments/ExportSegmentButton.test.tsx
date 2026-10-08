import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { switchLanguage, t } from '../../setup';
import { ToastProvider } from '../../../components/ui';
import ExportSegmentButton from '../../../components/segments/ExportSegmentButton';
import { countCsvRows, exportFileName, slugOf } from '../../../components/segments/exportFile';
import * as segmentsApi from '../../../api/segments';
import * as download from '../../../utils/download';
import { localToday } from '../../../utils/date';
import { makeApiError } from '../../mocks/api';

vi.mock('../../../api/segments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/segments')>();
  return { ...actual, exportCsv: vi.fn() };
});
vi.mock('../../../utils/download', () => ({ saveBlob: vi.fn() }));

const CSV = '﻿Patient number,First name\r\nP-1,"Sara\r\nAhmed"\r\nP-2,Omar';
const SEGMENT = { id: 'seg-1', name: 'VIP Patients' };

const renderButton = (props: Partial<Parameters<typeof ExportSegmentButton>[0]> = {}) =>
  render(
    <ToastProvider>
      <ExportSegmentButton segment={SEGMENT} {...props} />
    </ToastProvider>
  );

/** 024 T023 (contracts/ui.md `ExportSegmentButton`, spec US3): one click downloads the CSV and says how many rows it holds. */
describe('<ExportSegmentButton>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(segmentsApi.exportCsv).mockReset().mockResolvedValue({ blob: new Blob([CSV], { type: 'text/csv' }), fileName: 'segment-vip-patients-2026-10-08.csv' });
    vi.mocked(download.saveBlob).mockReset();
  });

  it('downloads the file in one click and reports the row count', async () => {
    renderButton();
    await userEvent.click(screen.getByRole('button', { name: t('segments.export.button_named', { name: SEGMENT.name }) }));
    await waitFor(() => expect(download.saveBlob).toHaveBeenCalledTimes(1));
    expect(segmentsApi.exportCsv).toHaveBeenCalledWith('seg-1', {}, `segment-vip-patients-${localToday()}.csv`);
    const [blob, name] = vi.mocked(download.saveBlob).mock.calls[0];
    expect(blob).toBeInstanceOf(Blob);
    expect(name).toBe('segment-vip-patients-2026-10-08.csv');
    expect(await screen.findByText(t('segments.export.done', { count: 2 }))).toBeInTheDocument();
  });

  it('keeps only the patients who agreed to marketing when the box is ticked (segment page)', async () => {
    renderButton({ withOption: true });
    await userEvent.click(screen.getByRole('checkbox', { name: t('segments.export.marketing_only') }));
    await userEvent.click(screen.getByRole('button', { name: t('segments.export.button') }));
    await waitFor(() => expect(segmentsApi.exportCsv).toHaveBeenCalledWith('seg-1', { marketing_only: true }, expect.any(String)));
  });

  it('shows the server’s reason when the export is refused (too many rows)', async () => {
    vi.mocked(segmentsApi.exportCsv).mockRejectedValue(makeApiError(422, 'A segment export is limited to 50000 patients; narrow the conditions and try again'));
    renderButton();
    await userEvent.click(screen.getByRole('button', { name: t('segments.export.button_named', { name: SEGMENT.name }) }));
    expect(await screen.findByText('A segment export is limited to 50000 patients; narrow the conditions and try again')).toBeInTheDocument();
    expect(download.saveBlob).not.toHaveBeenCalled();
  });

  it('is labelled in Arabic', async () => {
    await switchLanguage('ar');
    renderButton({ withOption: true });
    expect(screen.getByRole('button', { name: t('segments.export.button') })).toHaveTextContent('تصدير');
    expect(screen.getByRole('checkbox', { name: t('segments.export.marketing_only') })).toBeInTheDocument();
  });
});

describe('export helpers', () => {
  it('counts the data rows of a CSV text (quoted line breaks, the BOM and the header row aside)', () => {
    expect(countCsvRows(CSV)).toBe(2);
    expect(countCsvRows('﻿h1,h2')).toBe(0);
    expect(countCsvRows('')).toBe(0);
    expect(countCsvRows('h\r\n"a ""quoted"" cell, with a comma"\r\nb\r\n')).toBe(2);
  });

  it('names the file like the server does', () => {
    expect(slugOf('VIP Patients')).toBe('vip-patients');
    expect(slugOf('مرضى VIP')).toBe('مرضى-vip');
    expect(slugOf('  Recall due — 6 months!  ')).toBe('recall-due-6-months');
    expect(slugOf('***')).toBe('patients');
    expect(exportFileName('VIP Patients', '2026-10-08')).toBe('segment-vip-patients-2026-10-08.csv');
  });
});
