import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VisitsToInvoicePanel } from '../../../components/billing/VisitsToInvoicePanel';
import * as billingApi from '../../../api/billing';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/billing', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/billing')>()), visitsToInvoice: vi.fn() }));

const person = (name: string) => ({ id: name, name, name_ar: null });

/** Audit CLN-13 (D9): an appointment an Owner or Admin closed with no visit appears under Visits to invoice - Closed without a visit - with the reason. */
describe('<VisitsToInvoicePanel> - closed without a visit (D9)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(billingApi.visitsToInvoice).mockReset().mockImplementation(async (query = {}) =>
      query.state === 'no_visit'
        ? {
            state: 'no_visit', total: 1, skip: 0, take: 20,
            items: [{
              state: 'no_visit', encounter_id: null, appointment_id: 'a1', appointment_number: 'APT-00058', appointment_date: '2026-11-02', completed_at: '2026-11-02T09:00:00.000Z',
              patient: { ...person('Sara Ali'), patient_number: 'P-00001', status: 'active' }, provider: person('Dina Doctor'),
              reason: 'Seen elsewhere, no record needed', completed_by: person('Owner User'),
            }] as unknown as billingApi.NoVisitRow[],
          }
        : { state: 'not_invoiced', total: 0, skip: 0, take: 20, items: [] });
  });

  it('lists the appointment with its reason and who closed it when the state is picked', async () => {
    const user = userEvent.setup();
    renderPage(<VisitsToInvoicePanel providers={[]} />, { user: adminUser });
    await user.click(await screen.findByRole('radio', { name: 'Closed without a visit' }));
    expect(await screen.findByText('APT-00058')).toBeInTheDocument();
    expect(screen.getByText(/Seen elsewhere, no record needed/)).toBeInTheDocument();
    expect(screen.getByText(/Owner User/)).toBeInTheDocument();
    expect(billingApi.visitsToInvoice).toHaveBeenCalledWith(expect.objectContaining({ state: 'no_visit' }));
  });
});
