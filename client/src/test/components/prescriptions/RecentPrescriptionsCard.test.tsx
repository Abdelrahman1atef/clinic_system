import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Route } from 'react-router-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SummaryPrescriptions } from '../../../api/patients';
import { prescriptionsApi } from '../../../api/prescriptions';
import { OnCourseChip } from '../../../components/prescriptions/OnCourseChip';
import { RecentPrescriptionsCard } from '../../../components/prescriptions/RecentPrescriptionsCard';
import { printPrescription } from '../../../components/prescriptions/print';
import { flushRouteCommit, renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { issued, letterhead, prescription } from './fixtures';

vi.mock('../../../api/prescriptions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/prescriptions')>();
  return { ...actual, prescriptionsApi: { ...actual.prescriptionsApi, get: vi.fn(), create: vi.fn() } };
});
vi.mock('../../../components/prescriptions/print', () => ({
  printPrescription: vi.fn(async () => undefined),
  prescriptionPdf: vi.fn(async () => new Blob()),
  prescriptionFileName: () => 'prescription.pdf',
}));

const summary = (over: Partial<SummaryPrescriptions> = {}): SummaryPrescriptions => ({
  recent: [
    {
      id: 'rx2', number: 'RX-2026-00001', status: 'issued', issued_at: '2026-10-28T09:00:00.000Z', encounter_id: 'e0', prescriber: { name: 'Dina Doctor', name_ar: 'دينا' },
      items: [{ generic_name: 'Amoxicillin', strength: '500 mg', form: 'capsule' }, { generic_name: 'Ibuprofen', strength: '400 mg', form: 'tablet' }],
    },
    {
      id: 'rx1', number: 'RX-2026-00000', status: 'cancelled', issued_at: '2026-10-20T09:00:00.000Z', encounter_id: 'e00', prescriber: { name: 'Dina Doctor', name_ar: null },
      items: [{ generic_name: 'Clindamycin', strength: '300 mg', form: 'capsule' }],
    },
  ],
  on_course: [
    { number: 'RX-2026-00001', generic_name: 'Amoxicillin', ends_on: '2026-11-02' },
    { number: 'RX-2026-00001', generic_name: 'Ibuprofen', ends_on: '2026-10-30' },
  ],
  open_visit: { id: 'e9', encounter_number: 'ENC-00009' },
  ...over,
});

const renderCard = (props: Partial<Parameters<typeof RecentPrescriptionsCard>[0]> = {}) =>
  renderPage(<RecentPrescriptionsCard summary={summary()} canPrint canWrite {...props} />, {
    route: '/patients/p1',
    path: '/patients/:id',
    extraRoutes: <Route path="/encounters/:id" element={<p>Visit page</p>} />,
  });

/** 053 phase 1b (MVP v1.51 §28 RX19–RX20): the hub's *Recent prescriptions* card and the *on course* chip. */
describe('<RecentPrescriptionsCard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
  });

  it('lists the recent prescriptions with their drugs, and the running courses on top', async () => {
    renderCard();
    const card = screen.getByTestId('recent-prescriptions');
    expect(within(card).getByText('RX-2026-00001')).toBeInTheDocument();
    expect(within(card).getByText('Amoxicillin 500 mg · Ibuprofen 400 mg')).toBeInTheDocument();
    expect(within(card).getByText('Cancelled')).toBeInTheDocument();
    // The course that ends last first, "+1 more" for the other.
    expect(within(card).getByTestId('on-course-chip')).toHaveTextContent(/On Amoxicillin until .*\+1 more/);
  });

  it('prints an issued one straight away and never a cancelled one (RX19)', async () => {
    vi.mocked(prescriptionsApi.get).mockResolvedValue({ ...issued(), letterhead });
    renderCard();
    const prints = screen.getAllByRole('button', { name: 'Print' });
    expect(prints).toHaveLength(1);
    await userEvent.click(prints[0]);
    await waitFor(() => expect(printPrescription).toHaveBeenCalledWith(expect.objectContaining({ id: 'rx2' }), letterhead));
    expect(prescriptionsApi.get).toHaveBeenCalledWith('rx2');
  });

  it('repeats one into the open visit and opens its Prescription section, saying what could not be copied (RX19)', async () => {
    vi.mocked(prescriptionsApi.create).mockResolvedValue({
      ...prescription({ id: 'rx9', encounter_id: 'e9' }),
      skipped: [{ position: 2, generic_name: 'Ibuprofen', reason: 'inactive' }],
    });
    renderCard();
    await userEvent.click(screen.getByRole('button', { name: 'Repeat prescription RX-2026-00001 in visit ENC-00009' }));
    await waitFor(() => expect(prescriptionsApi.create).toHaveBeenCalledWith('e9', { repeat_of: 'rx2' }));
    await flushRouteCommit(() => screen.queryByText('Visit page') !== null);
    expect(await screen.findByText('Visit page')).toBeInTheDocument();
    expect(await screen.findByText('Not added: Ibuprofen (switched off)')).toBeInTheDocument();
  });

  it('offers no Repeat without an open visit, and no Print without the grant', () => {
    renderCard({ summary: summary({ open_visit: null }), canPrint: false });
    expect(screen.queryByRole('button', { name: /Repeat/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Print' })).not.toBeInTheDocument();
  });

  it('says when the patient has no prescription yet', () => {
    renderCard({ summary: null });
    expect(screen.getByText('No prescription issued yet')).toBeInTheDocument();
  });
});

describe('<OnCourseChip>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('names one drug once, even on two lines, and nothing when no course runs (RX20)', () => {
    const { container, rerender } = render(
      <OnCourseChip
        courses={[
          { number: 'RX-1', generic_name: 'Amoxicillin', ends_on: '2026-11-02' },
          { number: 'RX-2', generic_name: 'Amoxicillin', ends_on: '2026-10-30' },
        ]}
      />,
    );
    expect(screen.getByTestId('on-course-chip')).toHaveTextContent(/On Amoxicillin until/);
    expect(screen.getByTestId('on-course-chip')).not.toHaveTextContent('more');
    rerender(<OnCourseChip courses={[]} />);
    expect(container.querySelector('[data-testid="on-course-chip"]')).toBeNull();
  });
});
