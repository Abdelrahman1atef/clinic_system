import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProcedureDialog from '../../../components/encounters/ProcedureDialog';
import PlannedProcedureDialog from '../../../components/treatment-plans/PlannedProcedureDialog';
import { DocumentEditDialog } from '../../../components/documents/DocumentEditDialog';
import * as dentalApi from '../../../api/dental';
import * as servicesApi from '../../../api/services';
import * as providersApi from '../../../api/providers';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import type { DocumentDto } from '../../../api/documents';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { adultTeeth } from './fixtures';

vi.mock('../../../api/dental');
vi.mock('../../../api/encounters', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/encounters')>()), list: vi.fn(async () => ({ items: [], total: 0, skip: 0, take: 20 })) }));
vi.mock('../../../api/services', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/services')>()), list: vi.fn() }));
vi.mock('../../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/providers')>()), list: vi.fn() }));
vi.mock('../../../api/treatment-plans', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/treatment-plans')>()), listForPatient: vi.fn() }));

const user = { ...adminUser, permissions: [...adminUser.permissions, 'dental_chart:read'], preferences: { tooth_label_mode: 'fdi' } as Record<string, unknown> };
const tooth = (n: number) => document.querySelector(`g[data-tooth-number="${n}"]`) as SVGGElement;

beforeEach(() => {
  vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
  vi.mocked(providersApi.list).mockReset().mockResolvedValue([] as never);
  vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
  vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
  vi.mocked(dentalApi.listTeeth).mockReset().mockResolvedValue(adultTeeth());
});

/** 016 US3 — FR-017, FR-018, FR-023: the picker replaces the dialog body and hands the tooth back. */
describe('Pick on chart wiring', () => {
  // Owner 2026-10-23: a new entry may take several teeth, so its picker closes with *Use selection*.
  it('ProcedureDialog: picks a tooth, keeps the typed name and shows the surface picker; Back keeps the form', async () => {
    const u = userEvent.setup();
    renderPage(
      <ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={() => {}} />,
      { user },
    );
    await u.type(await screen.findByLabelText(/^Name/), 'Filling');
    await u.click(screen.getByRole('button', { name: 'Pick on chart' }));
    expect(await screen.findByTestId('tooth-picker')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save Changes' })).not.toBeInTheDocument(); // footer hidden while picking

    await u.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByTestId('tooth-picker')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Filling');

    await u.click(screen.getByRole('button', { name: 'Pick on chart' }));
    await waitFor(() => expect(tooth(19)).not.toBeNull());
    await u.click(tooth(19)); // FDI 36
    await u.click(screen.getByRole('button', { name: 'Use selection' }));
    expect(screen.queryByTestId('tooth-picker')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Filling');
    expect(screen.getByTestId('surface-picker')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeInTheDocument();
  });

  it('PlannedProcedureDialog: picks a tooth, and the button is disabled when content is locked', async () => {
    const u = userEvent.setup();
    const { unmount } = renderPage(
      <PlannedProcedureDialog open phaseId="ph1" patientId="p1" item={null} onClose={() => {}} onSaved={() => {}} />,
      { user },
    );
    await u.click(await screen.findByRole('button', { name: 'Pick on chart' }));
    await waitFor(() => expect(tooth(19)).not.toBeNull());
    await u.click(tooth(19));
    await u.click(screen.getByRole('button', { name: 'Use selection' }));
    expect(await screen.findByTestId('surface-picker')).toBeInTheDocument();
    unmount();

    renderPage(<PlannedProcedureDialog open phaseId="ph1" patientId="p1" item={null} contentLocked onClose={() => {}} onSaved={() => {}} />, { user });
    expect(await screen.findByRole('button', { name: 'Pick on chart' })).toBeDisabled();
  });

  it('Document edit dialog: several teeth are picked and returned to the teeth field', async () => {
    const u = userEvent.setup();
    const doc = {
      id: 'd1', patient_id: 'p1', branch_id: 'br1', encounter_id: null, uploaded_by: 'u1', file_name: 'x.png', file_size: 1, mime_type: 'image/png',
      category: 'xray', title: null, description: null, tooth_numbers: [3], is_private: false, archived_at: null, archived_by: null,
      created_at: '', updated_at: '', uploader: {}, archiver: null, encounter: null, previewable: true,
    } as unknown as DocumentDto;
    renderPage(<DocumentEditDialog open onClose={() => {}} document={doc} onSaved={() => {}} />, { user });
    await u.click(await screen.findByRole('button', { name: 'Pick on chart' }));
    await waitFor(() => expect(tooth(14)).not.toBeNull());
    await u.click(tooth(14));
    await u.click(screen.getByRole('button', { name: 'Use selection' }));
    expect(screen.queryByTestId('tooth-picker')).not.toBeInTheDocument();
    const field = document.getElementById('edit-teeth')!;
    const pressed = Array.from(field.querySelectorAll('button[aria-pressed="true"]')).map((b) => b.textContent);
    expect(pressed).toHaveLength(2);
  });
});
