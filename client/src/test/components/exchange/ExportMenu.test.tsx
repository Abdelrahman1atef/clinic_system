import { describe, it, expect, beforeEach, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ExportMenu } from '../../../components/exchange/ExportMenu';
import * as exchangeApi from '../../../api/exchange';
import * as download from '../../../utils/download';
import { renderPage } from '../../render';
import { switchLanguage, t } from '../../setup';
import { localToday } from '../../../utils/date';
import { adminUser, doctorUser } from '../../mocks/api';

vi.mock('../../../api/exchange', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/exchange')>()), exportPatientData: vi.fn() }));
vi.mock('../../../utils/download', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../utils/download')>()), saveBlob: vi.fn() }));

// jsdom's Blob has no text() — read it back with FileReader.
const readBlobText = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });

/**
 * 021 US14 (clinical_exchange) T133 — "export menu permissions and locked anonymise toggle" (FR-088, FR-089,
 * §20). `ExportMenu` (planned client/src/components/exchange/ExportMenu.tsx, T136) is the entry point to
 * exporting a patient's chart/perio data: it must only render for a user holding `clinical_data:export` or
 * `clinical_data:export_anonymised` (usePermissions' `can`/`canAny`), and non-Owner/Admin users must never be
 * able to turn the *anonymise* toggle off (it is forced on and disabled for them).
 *
 * The component does not exist yet (T136) — this suite is written first and is expected to fail to resolve/run
 * until then.
 */
describe('<ExportMenu> (permission gating + locked anonymise toggle)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('is not rendered for a user with neither export grant', () => {
    const noGrant = { ...adminUser, permissions: adminUser.permissions.filter((p) => !p.startsWith('clinical_data:')) };
    renderPage(<ExportMenu patientId="p1" />, { user: noGrant });
    expect(screen.queryByRole('button', { name: /export/i })).not.toBeInTheDocument();
  });

  it('renders for Owner/Admin (clinical_data:export) and allows turning anonymise off', async () => {
    const user = userEvent.setup();
    const owner = { ...adminUser, permissions: [...adminUser.permissions, 'clinical_data:export', 'clinical_data:export_anonymised'] };
    renderPage(<ExportMenu patientId="p1" />, { user: owner });
    await user.click(screen.getByRole('button', { name: /export/i }));
    const toggle = await screen.findByRole('checkbox', { name: /pseudonymi[sz]e/i });
    expect(toggle).not.toBeDisabled();
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
  });

  it('renders for a doctor (clinical_data:export_anonymised, own) with the anonymise toggle locked on', async () => {
    const user = userEvent.setup();
    const doctor = { ...doctorUser, permissions: [...doctorUser.permissions, 'clinical_data:export_anonymised'] };
    renderPage(<ExportMenu patientId="p1" />, { user: doctor });
    await user.click(screen.getByRole('button', { name: /export/i }));
    const toggle = await screen.findByRole('checkbox', { name: /pseudonymi[sz]e/i });
    expect(toggle).toBeChecked();
    expect(toggle).toBeDisabled();
  });
});

/**
 * Audit 2026-10-19 (A6-02): JSON (the default) and FHIR exports were fetched — and audited as an export — but nothing
 * was saved; only a CSV answer (a Blob) reached the disk.
 */
describe('<ExportMenu> saves every format', () => {
  const owner = { ...adminUser, permissions: [...adminUser.permissions, 'clinical_data:export', 'clinical_data:export_anonymised'] };
  const rows = [{ patient_token: 'pt-1', tooth: 14, condition: 'caries' }];
  const bundle = { resourceType: 'Bundle', type: 'collection', entry: [] };

  beforeEach(() => {
    vi.mocked(exchangeApi.exportPatientData).mockReset();
    vi.mocked(download.saveBlob).mockReset();
  });

  const exportAs = async (format: 'json' | 'csv' | 'fhir') => {
    const user = userEvent.setup();
    renderPage(<ExportMenu patientId="p1" />, { user: owner });
    await user.click(screen.getByRole('button', { name: t('exchange.export.title') }));
    if (format !== 'json') await user.selectOptions(await screen.findByLabelText(t('exchange.export.format')), format);
    await user.click(await screen.findByRole('button', { name: t('exchange.export.download') }));
    await waitFor(() => expect(download.saveBlob).toHaveBeenCalledTimes(1));
    return vi.mocked(download.saveBlob).mock.calls[0] as [Blob, string];
  };

  it('JSON (the default) is saved under a name that says what it holds and when, pretty-printed', async () => {
    vi.mocked(exchangeApi.exportPatientData).mockResolvedValue(rows);
    const [blob, name] = await exportAs('json');
    expect(exchangeApi.exportPatientData).toHaveBeenCalledWith('p1', { format: 'json', parts: ['chart'], anonymise: true });
    // 062 FR-040: whose file (anonymised: none), what it holds, when
    expect(name).toBe(`clinical-export-anonymised-chart-${localToday()}.json`);
    expect(blob.type).toBe('application/json');
    expect(await readBlobText(blob)).toBe(JSON.stringify(rows, null, 2));
  });

  it('FHIR is saved as .fhir.json with the FHIR media type', async () => {
    vi.mocked(exchangeApi.exportPatientData).mockResolvedValue(bundle);
    const [blob, name] = await exportAs('fhir');
    expect(exchangeApi.exportPatientData).toHaveBeenCalledWith('p1', { format: 'fhir', parts: ['chart'], anonymise: true });
    expect(name).toBe(`clinical-export-anonymised-chart-${localToday()}.fhir.json`);
    expect(blob.type).toBe('application/fhir+json');
    expect(JSON.parse(await readBlobText(blob))).toEqual(bundle);
  });

  it('CSV is saved as the file the API returned, under the same kind of name', async () => {
    const csv = new Blob(['a,b\r\n1,2'], { type: 'text/csv' });
    vi.mocked(exchangeApi.exportPatientData).mockResolvedValue(csv);
    const [blob, name] = await exportAs('csv');
    expect(blob).toBe(csv);
    expect(name).toBe(`clinical-export-anonymised-chart-${localToday()}.csv`);
  });
});
