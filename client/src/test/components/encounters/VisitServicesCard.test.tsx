import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VisitServicesCard } from '../../../components/encounters/VisitServicesCard';
import * as encountersApi from '../../../api/encounters';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { makeApiError } from '../../mocks/api';

vi.mock('../../../api/encounters', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/encounters')>()), updateProcedure: vi.fn() }));

const procedure = (id: string, name: string, over: Partial<encountersApi.Procedure> = {}): encountersApi.Procedure =>
  ({
    id, encounter_id: 'e1', patient_id: 'p1', service_id: null, provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' }, name, description: null, tooth_number: null,
    tooth_surface: null, quantity: 1, unit_price: '100.00', discount: '0.00', total_price: '100.00', status: 'completed', treatment_plan_id: null, planned_procedure_id: null,
    notes: null, performed_at: '2026-10-21T09:00:00.000Z', dental: null, ...over,
  }) as encountersApi.Procedure;

const ROWS = [procedure('pr1', 'Filling'), procedure('pr2', 'Scaling', { total_price: '50.00' }), procedure('pr3', 'X-ray', { status: 'cancelled' })];

const renderCard = (props: Partial<Parameters<typeof VisitServicesCard>[0]> = {}) => {
  const onCancelled = vi.fn();
  renderPage(
    <VisitServicesCard procedures={ROWS} plans={[]} showPlanBadges={false} editable onAdd={vi.fn()} onEdit={vi.fn()} onCancelled={onCancelled} {...props} />
  );
  return { onCancelled };
};

/** Reception notes N6/N7 (2026-10-21): select services, select all, cancel the selected ones; where the invoice comes from. */
describe('<VisitServicesCard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(encountersApi.updateProcedure).mockReset().mockImplementation(async (id) => ({ ...ROWS.find((p) => p.id === id)!, status: 'cancelled' }));
  });

  it('Select all picks every open service (never a cancelled one) and Cancel selected cancels them one by one after a confirmation', async () => {
    const user = userEvent.setup();
    const { onCancelled } = renderCard();
    expect(screen.queryByRole('checkbox', { name: 'Select X-ray' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Cancel selected/ })).toBeNull();

    await user.click(screen.getByRole('checkbox', { name: 'Select all services' }));
    expect(screen.getByRole('checkbox', { name: 'Select Filling' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Select Scaling' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Cancel selected (2)' }));

    const dialog = within(await screen.findByRole('dialog', { name: 'Cancel the selected services?' }));
    expect(dialog.getByText('Filling')).toBeInTheDocument();
    expect(dialog.getByText('Scaling')).toBeInTheDocument();
    expect(encountersApi.updateProcedure).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Cancel selected (2)' }));

    await waitFor(() => expect(onCancelled).toHaveBeenCalledTimes(1));
    expect(encountersApi.updateProcedure).toHaveBeenNthCalledWith(1, 'pr1', { status: 'cancelled' });
    expect(encountersApi.updateProcedure).toHaveBeenNthCalledWith(2, 'pr2', { status: 'cancelled' });
    expect(onCancelled.mock.calls[0][0].map((p: encountersApi.Procedure) => p.id)).toEqual(['pr1', 'pr2']);
    expect(await screen.findByText('Selected services cancelled (2)')).toBeInTheDocument();
  });

  it('one service can be picked alone; Keep them changes nothing', async () => {
    const user = userEvent.setup();
    const { onCancelled } = renderCard();
    await user.click(screen.getByRole('checkbox', { name: 'Select Scaling' }));
    await user.click(screen.getByRole('button', { name: 'Cancel selected (1)' }));
    await user.click(await screen.findByRole('button', { name: 'Keep them' }));
    expect(encountersApi.updateProcedure).not.toHaveBeenCalled();
    expect(onCancelled).not.toHaveBeenCalled();
    expect(screen.getByRole('checkbox', { name: 'Select Scaling' })).toBeChecked();
  });

  it('a refused cancel stops there: what was cancelled is reported, the error is shown, the rest stays selected', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.updateProcedure)
      .mockResolvedValueOnce({ ...ROWS[0], status: 'cancelled' })
      .mockRejectedValueOnce(makeApiError(409, 'The visit is no longer open'));
    const { onCancelled } = renderCard();
    await user.click(screen.getByRole('checkbox', { name: 'Select all services' }));
    await user.click(screen.getByRole('button', { name: 'Cancel selected (2)' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel selected (2)' }));
    expect(await screen.findByText('The visit is no longer open')).toBeInTheDocument();
    expect(onCancelled).toHaveBeenCalledWith([expect.objectContaining({ id: 'pr1', status: 'cancelled' })]);
    expect(screen.getByRole('checkbox', { name: 'Select Scaling' })).toBeChecked();
  });

  it('a finished visit (not editable) has no boxes, no add and no cancel, and shows the billing line it is given', () => {
    renderCard({ editable: false, billing: <p>billing line</p> });
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add procedure' })).toBeNull();
    expect(screen.getByTestId('visit-services-billing')).toHaveTextContent('billing line');
    expect(screen.getByTestId('visit-total')).toHaveTextContent('150.00');
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderCard();
    expect(screen.getByRole('checkbox', { name: 'تحديد كل الخدمات' })).toBeInTheDocument();
  });
});
