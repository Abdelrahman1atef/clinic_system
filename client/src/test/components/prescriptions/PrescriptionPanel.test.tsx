import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { prescriptionsApi, type VisitPrescriptions } from '../../../api/prescriptions';
import { drugCatalogApi } from '../../../api/drug-catalog';
import { PrescriptionPanel } from '../../../components/prescriptions/PrescriptionPanel';
import { printPrescription } from '../../../components/prescriptions/print';
import { ToastProvider } from '../../../components/ui/Toast';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { makeApiError } from '../../mocks/api';
import { amoxicillin, issued, prescription, visitData } from './fixtures';

vi.mock('../../../api/prescriptions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/prescriptions')>();
  return {
    ...actual,
    prescriptionsApi: { forVisit: vi.fn(), forPatient: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), discard: vi.fn(), issue: vi.fn(), cancel: vi.fn(), correct: vi.fn() },
  };
});
vi.mock('../../../api/drug-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/drug-catalog')>();
  return { ...actual, drugCatalogApi: { search: vi.fn(), mostUsed: vi.fn(), list: vi.fn(), create: vi.fn(), update: vi.fn(), activate: vi.fn(), deactivate: vi.fn() } };
});
vi.mock('../../../components/prescriptions/print', () => ({
  printPrescription: vi.fn(async () => undefined),
  prescriptionPdf: vi.fn(async () => new Blob()),
  prescriptionFileName: () => 'prescription.pdf',
}));

const findings = [{ id: 'd1', kind: 'diagnosis', code: 'K04.7', name: 'Periapical abscess', name_ar: 'خراج ذروي' }];

/** The panel with the page's state around it (the page owns the visit's prescriptions). */
function Harness({ initial, onChange }: { initial: VisitPrescriptions; onChange?: (d: VisitPrescriptions) => void }) {
  const [data, setData] = useState(initial);
  return (
    <ToastProvider>
      <PrescriptionPanel
        encounterId="e1"
        findings={findings}
        data={data}
        onChange={(next) => {
          setData(next);
          onChange?.(next);
        }}
        prescribeFor={null}
        onPrescribeHandled={() => undefined}
        canWrite
        canPrint
      />
    </ToastProvider>
  );
}

/** 053 (MVP v1.51 §28 RX2–RX10, SC-001): the visit's *Prescription* section. */
describe('<PrescriptionPanel>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(drugCatalogApi.mostUsed).mockResolvedValue([amoxicillin]);
    vi.mocked(drugCatalogApi.search).mockResolvedValue([amoxicillin]);
  });

  it('prints one drug in three clicks: the section, a most-used drug, Issue and print (SC-001)', async () => {
    const draft = prescription({ id: 'rx1' });
    vi.mocked(prescriptionsApi.create).mockResolvedValue(draft);
    const done = issued({ id: 'rx1' });
    vi.mocked(prescriptionsApi.issue).mockResolvedValue(done);
    renderPage(<Harness initial={visitData()} />);

    // Click 2 (the section is click 1): the box lists the clinic's most used — pick one.
    await userEvent.click(screen.getByLabelText('Add a drug'));
    await userEvent.click(await screen.findByRole('option', { name: /Amoxicillin 500 mg/ }));
    await waitFor(() => expect(prescriptionsApi.create).toHaveBeenCalledWith('e1', expect.objectContaining({ items: [expect.objectContaining({ drug_catalog_item_id: 'drug-amox', dose: 1, frequency: 'tid', duration_days: 5 })] })));

    // Click 3.
    await userEvent.click(await screen.findByRole('button', { name: 'Issue and print' }));
    await waitFor(() => expect(prescriptionsApi.issue).toHaveBeenCalledWith('rx1', expect.objectContaining({ acknowledged: [] })));
    await waitFor(() => expect(printPrescription).toHaveBeenCalledWith(done, expect.objectContaining({ clinic: expect.objectContaining({ license_number: 'MOH-9' }) })));
    expect(await screen.findByTestId('issued-prescription')).toHaveTextContent('RX-2026-00001');
  });

  it('turns the button into Issue anyway on a high warning and records the acknowledgement with the reason (RX10)', async () => {
    const high = { key: 'allergy_class:1:penicillin', severity: 'high' as const, item: 1, rule: 'allergy_class' as const, params: { drug: 'Amoxicillin', class: 'penicillin', with: 'Penicillin' } };
    renderPage(<Harness initial={visitData({ prescriptions: [prescription({ warnings: [high] })] })} />);
    const warnings = await screen.findByTestId('safety-warnings');
    expect(within(warnings).getByText(/High:/)).toBeInTheDocument();
    expect(within(warnings).getByText(/covers penicillins/)).toBeInTheDocument();
    vi.mocked(prescriptionsApi.issue).mockResolvedValue(issued({ id: 'rx1' }));
    await userEvent.type(screen.getByLabelText(/Reason for issuing anyway/), 'Tolerated before');
    await userEvent.click(screen.getByRole('button', { name: 'Issue anyway' }));
    await waitFor(() =>
      expect(prescriptionsApi.issue).toHaveBeenCalledWith('rx1', expect.objectContaining({ acknowledged: ['allergy_class:1:penicillin'], ack_reason: 'Tolerated before' })),
    );
  });

  it('shows a refused issue\'s new warnings instead of acknowledging them unseen', async () => {
    const high = { key: 'interaction:1:anticoagulant', severity: 'high' as const, item: 1, rule: 'interaction' as const, params: { drug: 'Amoxicillin', with: 'Warfarin' } };
    vi.mocked(prescriptionsApi.issue).mockRejectedValueOnce(
      makeApiError(409, 'Review the safety warnings', {}, { code: 'warnings_unacknowledged', warnings: [high], missing: [high.key] }),
    );
    renderPage(<Harness initial={visitData({ prescriptions: [prescription()] })} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Issue and print' }));
    expect(await screen.findByText(/interacts with the patient's medicine "Warfarin"/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Issue anyway' })).toBeInTheDocument();
  });

  it('says where the licence number is added and keeps Issue off without it (RX3)', async () => {
    renderPage(<Harness initial={visitData({ issuer: { is_provider: true, has_license: false }, prescriptions: [prescription()] })} />);
    expect(await screen.findByText(/Administration → Users → staff details/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Issue and print' })).toBeDisabled();
  });

  it('is read-only once the visit is closed (RX2) and offers print, correct and cancel on issued ones', async () => {
    renderPage(<Harness initial={visitData({ window_open: false, prescriptions: [issued()] })} />);
    expect(await screen.findByText(/The visit is closed/)).toBeInTheDocument();
    expect(screen.queryByTestId('prescription-editor')).not.toBeInTheDocument();
    const card = screen.getByTestId('issued-prescription');
    expect(within(card).getByRole('button', { name: 'Print' })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Cancel prescription' })).toBeInTheDocument();
    // *Correct* only inside the window.
    expect(within(card).queryByRole('button', { name: 'Correct' })).not.toBeInTheDocument();
  });

  it('cancels an issued prescription with a reason (RX8)', async () => {
    const onChange = vi.fn();
    vi.mocked(prescriptionsApi.cancel).mockResolvedValue(issued({ status: 'cancelled', cancel_reason: 'Wrong drug' }));
    renderPage(<Harness initial={visitData({ prescriptions: [issued()] })} onChange={onChange} />);
    await userEvent.click(within(await screen.findByTestId('issued-prescription')).getByRole('button', { name: 'Cancel prescription' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel prescription' }));
    expect(await within(dialog).findByText(/Give a reason of 3 to 300 characters/)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Wrong drug');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel prescription' }));
    await waitFor(() => expect(prescriptionsApi.cancel).toHaveBeenCalledWith('rx2', 'Wrong drug'));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });
});
