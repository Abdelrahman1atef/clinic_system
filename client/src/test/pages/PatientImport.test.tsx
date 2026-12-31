import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import PatientImport from '../../pages/PatientImport';
import RequirePermission from '../../components/RequirePermission';
import * as patientImportsApi from '../../api/patient-imports';
import * as branchesApi from '../../api/branches';
import { renderPage } from '../render';
import { switchLanguage, t } from '../setup';
import { adminUser, receptionistUser } from '../mocks/api';

vi.mock('../../api/patient-imports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patient-imports')>();
  return { ...actual, list: vi.fn(), get: vi.fn(), preview: vi.fn(), rows: vi.fn(), apply: vi.fn(), discard: vi.fn(), undo: vi.fn() };
});
vi.mock('../../api/branches', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/branches')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../components/patient-import/readFile', () => ({ readImportFile: vi.fn() }));

const importer = { ...adminUser, permissions: [...adminUser.permissions, 'patients:import'] };

const BRANCH = { id: 'br1', organization_id: 'org1', name: 'Main', name_ar: null, code: 'MAIN', address: null, city: null, country: 'SA', phone: null, email: null, is_main: true, status: 'active' as const };

const COLUMNS: patientImportsApi.ImportColumn[] = [
  { key: 'first_name', heading_en: 'First Name', heading_ar: 'الاسم الأول', required: true, example: 'John' },
  { key: 'last_name', heading_en: 'Last Name', heading_ar: 'اسم العائلة', required: true, example: 'Smith' },
  { key: 'phone', heading_en: 'Phone', heading_ar: 'رقم الهاتف', required: true, example: '+966500000001', format: 'phone' },
];

const summary = (over: Partial<patientImportsApi.PatientImportSummary> = {}): patientImportsApi.PatientImportSummary => ({
  id: 'imp-1',
  branch: { id: 'br1', name: 'Main', name_ar: null },
  file_name: 'patients.csv',
  status: 'previewed',
  failure_reason: null,
  total_rows: 2,
  ready_count: 1,
  incomplete_count: 0,
  duplicate_count: 1,
  refused_count: 0,
  created_count: 0,
  skipped_count: 0,
  removed_count: 0,
  kept_count: 0,
  ignored_columns: [],
  created_by: { id: 'u1', name: 'Admin User' },
  applied_by: null,
  undone_by: null,
  applied_at: null,
  undone_at: null,
  expires_at: new Date(Date.now() + 3600_000).toISOString(),
  created_at: new Date().toISOString(),
  can_apply: true,
  can_discard: true,
  can_undo: false,
  ...over,
});

const renderImport = (user: typeof importer = importer) =>
  renderPage(
    <RequirePermission permission="patients:import">
      <PatientImport />
    </RequirePermission>,
    { route: '/patients/import', path: '/patients/import', user, extraRoutes: <Route path="/dashboard" element={<p>dashboard page</p>} /> }
  );

describe('<PatientImport>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(branchesApi.list).mockReset().mockResolvedValue([BRANCH]);
    vi.mocked(patientImportsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, columns: COLUMNS });
    vi.mocked(patientImportsApi.preview).mockReset();
    vi.mocked(patientImportsApi.rows).mockReset().mockResolvedValue({ items: [], total: 0 });
    vi.mocked(patientImportsApi.apply).mockReset();
    vi.mocked(patientImportsApi.discard).mockReset();
    vi.mocked(patientImportsApi.undo).mockReset();
    vi.mocked(patientImportsApi.get).mockReset();
  });

  it('offers an Excel template button and a CSV template button', async () => {
    renderImport();
    expect(await screen.findByRole('button', { name: t('patient_import.template_xlsx') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('patient_import.template_csv') })).toBeInTheDocument();
  });

  it('sends a user without Patients Import to the dashboard', async () => {
    renderImport(receptionistUser as typeof importer);
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
  });

  it('picks a file, previews the counts and lists the ready group', async () => {
    const { readImportFile } = await import('../../components/patient-import/readFile');
    vi.mocked(readImportFile).mockResolvedValue({ ok: true, data: { header: ['First Name', 'Last Name', 'Phone'], rows: [['John', 'Smith', '+966500000001']] } });
    vi.mocked(patientImportsApi.preview).mockResolvedValue(summary());
    vi.mocked(patientImportsApi.rows).mockResolvedValue({ items: [{ n: 2, incomplete: false, values: { first_name: 'John', last_name: 'Smith', phone: '+966500000001' } }], total: 1 });

    renderImport();
    const input = (await screen.findByLabelText(t('patient_import.choose_file'))) as HTMLInputElement;
    await userEvent.upload(input, new File(['irrelevant'], 'patients.csv', { type: 'text/csv' }));

    await waitFor(() => expect(patientImportsApi.preview).toHaveBeenCalledWith({ branch_id: 'br1', file_name: 'patients.csv', header: ['First Name', 'Last Name', 'Phone'], rows: [['John', 'Smith', '+966500000001']] }));
    expect(await screen.findByText('John')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('patient_import.apply', { count: 1 }) })).toBeInTheDocument();
  });

  it('shows a reading error without calling the server', async () => {
    const { readImportFile } = await import('../../components/patient-import/readFile');
    vi.mocked(readImportFile).mockResolvedValue({ ok: false, error: 'patient_import.too_large' });

    renderImport();
    const input = (await screen.findByLabelText(t('patient_import.choose_file'))) as HTMLInputElement;
    await userEvent.upload(input, new File(['x'], 'big.csv', { type: 'text/csv' }));

    expect(await screen.findByText(t('patient_import.too_large'))).toBeInTheDocument();
    expect(patientImportsApi.preview).not.toHaveBeenCalled();
  });

  it('ticking a duplicate increases the Import N patients count', async () => {
    const { readImportFile } = await import('../../components/patient-import/readFile');
    vi.mocked(readImportFile).mockResolvedValue({ ok: true, data: { header: [], rows: [] } });
    vi.mocked(patientImportsApi.preview).mockResolvedValue(summary());

    vi.mocked(patientImportsApi.rows).mockImplementation(async (_id, group) =>
      group === 'duplicate'
        ? {
            items: [{ n: 3, incomplete: false, values: { first_name: 'Dup', last_name: 'Row', phone: '+966500000002' }, match: { kind: 'row', row: 2, by: 'phone_name' } }],
            total: 1,
          }
        : { items: [], total: 0 }
    );

    renderImport();
    const input = (await screen.findByLabelText(t('patient_import.choose_file'))) as HTMLInputElement;
    await userEvent.upload(input, new File(['x'], 'patients.csv', { type: 'text/csv' }));
    expect(await screen.findByRole('button', { name: t('patient_import.apply', { count: 1 }) })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: `${t('patient_import.groups.duplicate')} (1)` }));
    const checkbox = await screen.findByRole('checkbox', { name: t('patient_import.include_row') });
    await userEvent.click(checkbox);

    expect(await screen.findByRole('button', { name: t('patient_import.apply', { count: 2 }) })).toBeInTheDocument();
  });

  it('applies the import and shows the result', async () => {
    const { readImportFile } = await import('../../components/patient-import/readFile');
    vi.mocked(readImportFile).mockResolvedValue({ ok: true, data: { header: [], rows: [] } });
    vi.mocked(patientImportsApi.preview).mockResolvedValue(summary());
    vi.mocked(patientImportsApi.apply).mockResolvedValue(summary({ status: 'applied', created_count: 1, skipped_count: 0, refused_count: 0 }));

    renderImport();
    const input = (await screen.findByLabelText(t('patient_import.choose_file'))) as HTMLInputElement;
    await userEvent.upload(input, new File(['x'], 'patients.csv', { type: 'text/csv' }));
    await userEvent.click(await screen.findByRole('button', { name: t('patient_import.apply', { count: 1 }) }));

    expect(await screen.findByText(t('patient_import.result.success', { created: 1, skipped: 0, refused: 0 }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('patient_import.result.open_patients') })).toBeInTheDocument();
  });

  it('shows the import history and undoes an import after confirming, listing the kept patients', async () => {
    vi.mocked(patientImportsApi.list).mockResolvedValue({
      items: [summary({ status: 'applied', can_apply: false, can_discard: false, can_undo: true, created_count: 2 })],
      total: 1,
      columns: COLUMNS,
    });
    vi.mocked(patientImportsApi.undo).mockResolvedValue({
      import: summary({ status: 'undone', removed_count: 1, kept_count: 1 }),
      kept: [{ patient_id: 'p1', patient_number: 'P-00002', name: 'Kept Patient', reasons: ['has_appointments'] }],
    });

    renderImport();
    await screen.findByText('patients.csv');
    await userEvent.click(screen.getByRole('button', { name: t('patient_import.history.undo') }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: t('patient_import.undo.confirm') }));

    await waitFor(() => expect(patientImportsApi.undo).toHaveBeenCalledWith('imp-1'));
    const keptItem = await screen.findByTestId('kept-p1');
    expect(keptItem).toHaveTextContent('Kept Patient');
    expect(keptItem).toHaveTextContent(t('patient_import.kept_reasons.has_appointments'));
  });

  it('is written in Arabic', async () => {
    await switchLanguage('ar');
    renderImport();
    expect(await screen.findByRole('button', { name: t('patient_import.template_xlsx') })).toBeInTheDocument();
  });
});
